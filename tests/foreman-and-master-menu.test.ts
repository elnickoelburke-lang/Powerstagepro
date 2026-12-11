/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Protocol & Orchestrator Verification Suite for:
 * - Gemini Foreman background supervisor (error capture, fingerprint deduplication, persistent problem escalation)
 * - Master Command Menu catalog wiring ('master-menu' -> Connect group)
 * - Elevated permission command builder & audit parser + UMCF state/interception engine
 * - Cross-platform host elevation script generators (Windows PowerShell, macOS, Linux udev)
 */

import assert from 'node:assert/strict';
import {
  ALL_WORKSPACE_TOOLS,
  findGroupForTab,
  findToolEntry,
  searchWorkspaceTools,
} from '../src/constants/workspaceCatalog';
import {
  geminiForeman,
  normalizeIssueFingerprint,
} from '../src/utils/geminiForemanService';
import { PowerStageUMCFEngine } from '../src/utils/powerStageUmcfEngine';
import {
  ELEVATED_ALL_PERMISSION_IDS,
  auditDeviceElevatedPermissions,
  buildAuthorizedPermissionGrantCommands,
  buildFullElevatedStackPlan,
  buildMacOsAdminElevationScript,
  buildWindowsAdminElevationScript,
  buildWindowsUacAuditCommand,
  buildWindowsUacConsentCommand,
  buildWindowsUacSelfElevatingScript,
  executeElevatedPermissionStack,
  parseWindowsUacAuditOutput,
} from '../src/utils/osPermissionProvisioner';
import {
  CANONICAL_PROTOCOL_GOAL,
  buildProtocolHandshakePacket,
  executePairEnableAdbElevatePipeline,
} from '../src/utils/pairAdbElevatePipeline';
import {
  ALL_CENTRAL_MODAL_LAUNCHERS,
  CENTRAL_MODAL_DOMAINS,
  findCentralModalLauncher,
  searchCentralModalLaunchers,
} from '../src/constants/centralUiRegistry';
import {
  FLOOR_PRESETS,
  isTabVisibleInFloorPreset,
} from '../src/constants/floorPresets';
import { runFrontierMilestoneAudit } from '../src/utils/frontierMilestoneEngine';
import { runUnifiedMasterConvergence } from '../src/utils/unifiedMasterOrchestrator';
import {
  PLAIN_CHANNEL_GUIDES,
  PLAIN_FRONTIER_GUIDES,
  QUICK_HOWTO_PLAYBOOK,
} from '../src/constants/plainEnglishGuides';
import { CHANNEL_CATALOG, unifiedConsoleBridge } from '../src/utils/unifiedConsoleBridge';
import { unifiedTransportMesh } from '../src/utils/unifiedTransportMesh';
import { runSinglePromptUnifiedBootstrap } from '../src/utils/singlePromptBootstrapper';
import {
  DIRECT_COMMAND_ACTIONS,
  searchDirectCommandActions,
} from '../src/constants/directCommandActions';
import {
  registerUniversalAdbShellDelegate,
  sharedWebUsbAdb,
} from '../src/utils/webUsbAdbTransport';
import {
  registerUniversalFastbootDelegate,
  sharedWebUsbFastboot,
} from '../src/utils/webUsbFastbootTransport';
import { OEM_PROFILES } from '../src/data/oemProfiles';
import {
  TRANSPORT_CAPABILITY_MATRIX,
  buildPreWipeProvisionHandoffBundle,
  resolveTransportLiaisonPlan,
  runPostResetProvisionStage,
  runPreWipeLifecycleStages,
} from '../src/utils/transportLiaisonLifecycle';
import { unifiedBenchSession } from '../src/utils/unifiedBenchSession';
import { sharedUmcfEngine } from '../src/utils/powerStageUmcfEngine';
import {
  classifyUsbSiliconDescriptor,
  inspectSiliconHalSnapshot,
} from '../src/utils/siliconHalEngine';
import { rebootResilientWatchdog } from '../src/utils/rebootResilientWatchdog';
import {
  convergeDesiredDeviceState,
  runStateDriftAudit,
} from '../src/utils/stateConvergenceEngine';
import {
  issueSignedComplianceDossier,
  verifyComplianceDossier,
} from '../src/utils/cryptographicAttestationLedger';
import {
  analyzeDiagnosticTextForRootCauses,
  executeClosedLoopRemediation,
  runClosedLoopHardwareTriage,
} from '../src/utils/closedLoopDiagnostician';

async function run() {
  // 1. Simulation: Master Command Menu & Central UI 53-modal registry integrity
  const masterTool = findToolEntry('master-menu');
  assert.ok(masterTool, 'master-menu must be registered in ALL_WORKSPACE_TOOLS');
  assert.equal(findGroupForTab('master-menu').id, 'connect', 'master-menu must resolve to connect group');
  assert.ok(
    searchWorkspaceTools('foreman').some((t) => t.id === 'master-menu'),
    'Search for "foreman" must locate master-menu'
  );
  assert.ok(ALL_WORKSPACE_TOOLS.length >= 45, 'Master menu must expose full app workbench catalog');

  // Verify all 53 Central UI modal launchers have unique IDs & valid domains
  assert.equal(ALL_CENTRAL_MODAL_LAUNCHERS.length, 53, 'All 53 specialized tool modals must be linked in Central UI');
  const modalIds = new Set(ALL_CENTRAL_MODAL_LAUNCHERS.map((m) => m.id));
  assert.equal(modalIds.size, ALL_CENTRAL_MODAL_LAUNCHERS.length, 'Central modal IDs must be unique');
  const validDomains = new Set(CENTRAL_MODAL_DOMAINS.map((d) => d.id));
  for (const modal of ALL_CENTRAL_MODAL_LAUNCHERS) {
    assert.ok(validDomains.has(modal.domain), `Modal "${modal.id}" must belong to a valid domain`);
    assert.ok(findCentralModalLauncher(modal.id), `findCentralModalLauncher("${modal.id}") must resolve`);
    assert.ok(modal.plainSummary.trim().length > 10, `Modal "${modal.id}" must include plainSummary`);
    assert.ok(modal.howToUse.trim().length > 10, `Modal "${modal.id}" must include howToUse`);
  }
  for (const tool of ALL_WORKSPACE_TOOLS) {
    assert.ok(tool.plainSummary.trim().length > 10, `Workspace tool "${tool.id}" must include plainSummary`);
    assert.ok(tool.howToUse.trim().length > 10, `Workspace tool "${tool.id}" must include howToUse`);
  }
  assert.equal(CHANNEL_CATALOG.length, 14, 'CHANNEL_CATALOG must define all 14 delivery channels');
  for (const channel of CHANNEL_CATALOG) {
    const guide = PLAIN_CHANNEL_GUIDES[channel.id];
    assert.ok(guide, `Channel "${channel.id}" must have a plain-English guide`);
    assert.ok(guide.whenToPick.trim().length > 5);
    assert.ok(guide.plainSummary.trim().length > 10);
    assert.ok(guide.howToUse.trim().length > 10);
  }
  assert.equal(QUICK_HOWTO_PLAYBOOK.length, 4, 'Quick how-to playbook must have 4 core steps');
  assert.ok(
    searchCentralModalLaunchers('winusb', 'delivery').some((m) => m.id === 'windows_driver_fix'),
    'Central modal search must find domain-scoped tools'
  );
  assert.ok(
    searchCentralModalLaunchers('broken screen').some((m) => m.id === 'screen_mirror'),
    'Plain-English search for "broken screen" must resolve screen_mirror'
  );
  assert.ok(
    searchWorkspaceTools('wifi').length > 0,
    'Plain-English workspace search for "wifi" must return matching tools'
  );
  for (const preset of FLOOR_PRESETS) {
    assert.equal(
      isTabVisibleInFloorPreset(preset.id, 'master-menu'),
      true,
      `Central UI (master-menu) must stay accessible under floor preset "${preset.id}"`
    );
  }

  // 2. Simulation: Gemini Foreman error fingerprinting & persistent problem escalation
  geminiForeman.clearIssues();
  const fp1 = normalizeIssueFingerprint('bridge', 'USB timeout after 3500ms on session 12345678-1234-1234-1234-1234567890ab');
  const fp2 = normalizeIssueFingerprint('bridge', 'USB timeout after 4200ms on session abcdef01-2345-6789-abcd-ef0123456789');
  assert.equal(fp1, fp2, 'Dynamic numeric and UUID values must normalize to identical fingerprint');

  const first = geminiForeman.reportIssue('bridge', 'Host Bridge 127.0.0.1:8765 connection refused (attempt 10)', 'error');
  assert.equal(first.occurrences, 1);
  assert.equal(first.persistent, false, 'Single occurrence must not be marked persistent');

  const second = geminiForeman.reportIssue('bridge', 'Host Bridge 127.0.0.1:8765 connection refused (attempt 20)', 'error');
  assert.equal(second.occurrences, 2, 'Duplicate fingerprint must increment occurrences');
  assert.equal(second.persistent, true, 'Second occurrence must escalate to persistent problem');
  assert.equal(geminiForeman.getSnapshot().persistentIssueCount, 1);

  geminiForeman.resolveAllIssues();
  assert.equal(geminiForeman.getSnapshot().openIssueCount, 0, 'resolveAllIssues must clear open count');
  assert.equal(geminiForeman.getSnapshot().persistentIssueCount, 0);
  geminiForeman.clearIssues();

  // 3. Simulation: Elevated OS scripts & unified protocol convergence contract
  const winPs1 = buildWindowsAdminElevationScript();
  assert.ok(winPs1.includes('#Requires -RunAsAdministrator'), 'Windows script must require Administrator');
  assert.ok(winPs1.includes('UsbAllowDevicesForUrls'), 'Windows script must configure WebUSB Admin policy');

  const macSh = buildMacOsAdminElevationScript();
  assert.ok(macSh.includes('#!/usr/bin/env bash'), 'macOS script must have bash shebang');

  // 3b. Windows UAC (User Account Control) Audit, Integrity Level & Authorized -Verb RunAs Launcher
  assert.ok(
    searchCentralModalLaunchers('uac').some((m) => m.id === 'elevated_permissions'),
    'Central UI search for "uac" must resolve to elevated_permissions'
  );
  const uacAuditCmd = buildWindowsUacAuditCommand();
  assert.ok(uacAuditCmd.includes('EnableLUA') && uacAuditCmd.includes('ConsentPromptBehaviorAdmin'));

  const mediumParsed = parseWindowsUacAuditOutput(
    [
      'PS_UAC_PLATFORM=Win32NT',
      'PS_UAC_USER=BENCH\\Technician',
      'PS_UAC_HOST=DEPOT-WIN11',
      'PS_UAC_IS_ADMIN=False',
      'PS_UAC_INTEGRITY_SID=S-1-16-8192',
      'PS_UAC_ENABLE_LUA=1',
      'PS_UAC_CONSENT_ADMIN=5',
      'PS_UAC_SECURE_DESKTOP=1',
    ].join('\n')
  );
  assert.equal(mediumParsed.ok, true);
  assert.equal(mediumParsed.integrityLevel, 'Medium');
  assert.equal(mediumParsed.isElevatedAdmin, false);
  assert.equal(mediumParsed.uacEnabled, true);
  assert.equal(mediumParsed.canPromptWithRunAs, true);
  assert.equal(mediumParsed.promptOnSecureDesktop, 1);

  const highParsed = parseWindowsUacAuditOutput(
    [
      'PS_UAC_PLATFORM=Win32NT',
      'PS_UAC_USER=BENCH\\Admin',
      'PS_UAC_HOST=DEPOT-WIN11',
      'PS_UAC_IS_ADMIN=True',
      'PS_UAC_INTEGRITY_SID=S-1-16-12288',
      'PS_UAC_ENABLE_LUA=1',
      'PS_UAC_CONSENT_ADMIN=2',
      'PS_UAC_SECURE_DESKTOP=1',
    ].join('\n')
  );
  assert.equal(highParsed.ok, true);
  assert.equal(highParsed.integrityLevel, 'High');
  assert.equal(highParsed.isElevatedAdmin, true);
  assert.equal(highParsed.canPromptWithRunAs, false);

  const nonWinParsed = parseWindowsUacAuditOutput('PS_UAC_NON_WINDOWS=1');
  assert.equal(nonWinParsed.ok, false);
  assert.equal(nonWinParsed.platform, 'non_windows');

  const uacConsentCmd = buildWindowsUacConsentCommand('usb_policy', 'https://powerstage.pro');
  assert.ok(uacConsentCmd.includes('-Verb RunAs'), 'UAC consent command must use official -Verb RunAs');
  assert.ok(!/fodhelper|eventvwr|ms-settings/i.test(uacConsentCmd), 'Must never emit UAC elevation exploits');

  const uacPs1 = buildWindowsUacSelfElevatingScript('https://powerstage.pro');
  assert.ok(uacPs1.includes('-Verb RunAs'), 'Self-elevating UAC launcher must use -Verb RunAs');
  assert.ok(uacPs1.includes('UsbAllowDevicesForUrls'), 'Self-elevating UAC launcher must configure WebUSB policy');

  const packet = buildProtocolHandshakePacket('switchboard_wss', {
    packageName: 'com.powerstage.staging',
    roomCode: 'PS99',
  });
  assert.equal(packet.protocol, 'PS_CONVERGE_V1');
  assert.equal(packet.goal, CANONICAL_PROTOCOL_GOAL);
  assert.deepEqual(packet.steps, ['PAIR_DEVICE', 'ENABLE_ADB', 'ELEVATE_ADMIN_OR_ROOT_PERMISSIONS']);

  const fullPlan = buildFullElevatedStackPlan('com.powerstage.staging');
  assert.equal(fullPlan.permissionIds.length, ELEVATED_ALL_PERMISSION_IDS.length);
  const fullCmds = buildAuthorizedPermissionGrantCommands(fullPlan);
  assert.ok(fullCmds[0].startsWith('dpm set-device-owner '), 'First command must enroll Device Owner');
  const lastPm = fullCmds.reduce((acc, cmd, idx) => (cmd.startsWith('pm grant ') ? idx : acc), -1);
  const firstAppOps = fullCmds.findIndex((cmd) => cmd.startsWith('appops set '));
  assert.ok(lastPm > 0 && firstAppOps > lastPm, 'All pm grant commands must precede appops set commands');

  // 4. Test transport command recorder verifying Elevated Stack + Audit command format
  function createTestCommandRecorder() {
    const executed: string[] = [];
    const granted = new Set<string>();
    const appops = new Map<string, string>();
    let deviceProvisioned = false;
    let userSetupComplete = false;
    let isDeviceOwner = false;
    const execute = async (cmd: string) => {
      executed.push(cmd);
      const clean = cmd.trim();
      const transport = 'TEST_HARNESS';
      if (clean.includes('settings put global device_provisioned 1')) deviceProvisioned = true;
      if (clean.includes('settings put secure user_setup_complete 1')) userSetupComplete = true;
      if (clean === 'settings get global adb_enabled') {
        return { ok: true, transport, stdout: '1' };
      }
      if (clean.startsWith('dpm set-device-owner')) {
        isDeviceOwner = true;
        return { ok: true, transport, stdout: 'Success: Device owner set to active admin' };
      }
      if (clean.startsWith('pm grant ')) {
        const parts = clean.split(/\s+/);
        if (parts[3]) granted.add(parts[3]);
        return { ok: true, transport, stdout: '' };
      }
      if (clean.startsWith('appops set ')) {
        const parts = clean.split(/\s+/);
        if (parts[3] && parts[4]) appops.set(parts[3], parts[4]);
        return { ok: true, transport, stdout: '' };
      }
      if (clean.includes('appops get ')) {
        return {
          ok: true,
          transport,
          stdout: Array.from(appops.entries())
            .map(([k, v]) => `${k}: ${v}`)
            .join('\n'),
        };
      }
      if (clean.includes('dumpsys deviceidle whitelist') && !clean.includes('+')) {
        return { ok: true, transport, stdout: 'user,com.powerstage.staging,10234' };
      }
      if (clean.includes('deviceidle whitelist +')) {
        return { ok: true, transport, stdout: 'Added: com.powerstage.staging' };
      }
      if (clean.includes('settings get secure enabled_accessibility_services')) {
        return { ok: true, transport, stdout: 'com.powerstage.staging/.PowerStageAccessibilityService' };
      }
      if (clean.includes('enabled_accessibility_services')) {
        return { ok: true, transport, stdout: '' };
      }
      if (clean.includes('dumpsys device_policy')) {
        return {
          ok: true,
          transport,
          stdout: isDeviceOwner
            ? 'Device Owner:\n  admin=ComponentInfo{com.powerstage.staging/.PowerStageAdminReceiver}'
            : 'No device owner.',
        };
      }
      if (clean.includes('dumpsys package ')) {
        const list = Array.from(granted)
          .map((p) => `      ${p}: granted=true, flags=[ USER_SENSITIVE_WHEN_GRANTED ]`)
          .join('\n');
        return { ok: true, transport, stdout: `Packages:\n    grantedPermissions:\n${list}` };
      }
      if (clean.includes('su -c id') || clean.includes('su 0 id')) {
        return { ok: true, transport, stdout: 'uid=0(root) gid=0(root)' };
      }
      return { ok: true, transport, stdout: 'OK' };
    };
    return {
      execute,
      getExecuted: () => executed,
      getState: () => ({ deviceProvisioned, userSetupComplete }),
    };
  }

  const testTransport = createTestCommandRecorder();
  const execReport = await executeElevatedPermissionStack(fullPlan, testTransport.execute);
  assert.equal(execReport.failed, 0, 'All elevated stack commands must dispatch cleanly');
  assert.equal(execReport.succeeded, fullCmds.length);

  const audit = await auditDeviceElevatedPermissions('com.powerstage.staging', testTransport.execute);
  assert.equal(audit.ok, true, 'Elevated audit parser must succeed');
  assert.equal(audit.isDeviceOwner, true, 'Device Owner audit check must parse active admin');
  assert.equal(audit.dozeWhitelisted, true, 'Battery whitelist audit check must parse');
  assert.equal(audit.accessibilityBound, true, 'Accessibility service audit check must parse');
  assert.equal(audit.grantedCount, audit.totalCount, 'All audited elevated privileges must report granted');

  // 5. Unified 3-stage Pair -> Enable ADB -> Elevate (Admin / Root) pipeline contract
  const pipelineTransport = createTestCommandRecorder();
  const converged = await executePairEnableAdbElevatePipeline({
    packageName: 'com.powerstage.staging',
    executor: pipelineTransport.execute,
  });
  assert.equal(converged.ok, true, 'Unified Pair -> Enable ADB -> Elevate pipeline must succeed');
  assert.equal(converged.goal, CANONICAL_PROTOCOL_GOAL);
  assert.equal(converged.stages.length, 3);
  assert.ok(
    converged.stages.every((s) => s.status === 'completed'),
    'All 3 stages (Pair, Enable ADB, Elevate Admin/Root Permissions) must complete cleanly'
  );
  assert.equal(converged.hasAdminAccess, true);
  assert.equal(converged.hasRootAccess, true);
  assert.equal(converged.authorityLevel, 'root');
  assert.equal(converged.auditReport?.isDeviceOwner, true);
  assert.equal(converged.auditReport?.grantedCount, converged.auditReport?.totalCount);

  // 6. Frontier Technological Milestones & Setback Acquisition Engine
  const frontierReport = await runFrontierMilestoneAudit();
  assert.equal(frontierReport.milestones.length, 7, 'Must evaluate all 7 Frontier technological milestones');
  for (const milestone of frontierReport.milestones) {
    const guide = PLAIN_FRONTIER_GUIDES[milestone.id];
    assert.ok(guide, `Frontier milestone "${milestone.id}" must have a plain-English guide`);
    assert.ok(guide.plainTitle.trim().length > 5);
    assert.ok(guide.plainSetback.trim().length > 10);
    assert.ok(guide.plainFix.trim().length > 10);
    assert.ok(guide.howToUse.trim().length > 10);
  }
  const airgapMilestone = frontierReport.milestones.find((m) => m.id === 'airgap_lockstep_crypto');
  assert.equal(
    airgapMilestone?.status,
    'acquired',
    `Air-Gap Acoustic+Optical Lock-Step must pass live verification (${airgapMilestone?.evidence})`
  );
  const shaMilestone = frontierReport.milestones.find((m) => m.id === 'phoenix_usb_wifi_pivot');
  assert.equal(
    shaMilestone?.status,
    'acquired',
    `WebCrypto SHA-256 chain verification must pass (${shaMilestone?.evidence})`
  );
  assert.ok(
    frontierReport.frontierReadinessScore >= 0 && frontierReport.frontierReadinessScore <= 100,
    'Readiness score must stay in 0-100 range'
  );

  // 7. Foreman 402 Upstream Credits-Depleted Fallback & Circuit Breaker
  const originalFetch = globalThis.fetch;
  let foremanFetchHits = 0;
  globalThis.fetch = (async () => {
    foremanFetchHits += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        degraded: true,
        upstreamCode: 'CREDITS_DEPLETED',
        upstreamError: 'Gemini API prepayment credits are depleted for the configured project key.',
        model: 'deterministic-foreman-local',
        analyzedAt: new Date().toISOString(),
        report: {
          overallStatus: 'NOMINAL',
          healthScore: 95,
          foremanSummary: 'Local Foreman Fallback active.',
          detectedIssues: [],
          recommendedChecks: ['Run 3-Tier Suite'],
          autoHealActions: ['REPROBE_BRIDGES'],
        },
      }),
    } as any;
  }) as typeof fetch;

  try {
    geminiForeman.clearIssues();
    const fallbackReport = await geminiForeman.requestForemanAnalysis('master_menu_manual');
    assert.ok(fallbackReport, 'Foreman must return deterministic fallback report on 402 degradation');
    assert.equal(fallbackReport!.model, 'deterministic-foreman-local');
    assert.ok(
      geminiForeman.getSnapshot().lastAnalysisError?.includes('prepayment credits are depleted'),
      'Foreman snapshot must honestly expose upstream billing notice'
    );
    assert.equal(foremanFetchHits, 1);

    // Background trigger while circuit-breaker cooldown is active must NOT hammer upstream endpoint
    const cooledReport = await geminiForeman.requestForemanAnalysis('runtime_error');
    assert.equal(cooledReport?.model, 'deterministic-foreman-local');
    assert.equal(foremanFetchHits, 1, 'Circuit breaker must prevent redundant background API calls during cooldown');
    geminiForeman.clearIssues();
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 8. End-to-End 6-Layer Unified Master Convergence (Bridges + UAC + Pair/ADB/Elevate + OOBE + Frontier + Foreman)
  const unifiedRecorder = createTestCommandRecorder();
  const unifiedResult = await runUnifiedMasterConvergence({
    packageName: 'com.powerstage.staging',
    setupPackage: 'com.google.android.setupwizard',
    executor: unifiedRecorder.execute,
    hostExecutor: async () => ({
      ok: true,
      output: [
        'PS_UAC_PLATFORM=Win32NT',
        'PS_UAC_USER=DEPOT\\Admin',
        'PS_UAC_HOST=BENCH-UNIFIED-01',
        'PS_UAC_IS_ADMIN=True',
        'PS_UAC_INTEGRITY_SID=S-1-16-12288',
        'PS_UAC_ENABLE_LUA=1',
        'PS_UAC_CONSENT_ADMIN=2',
        'PS_UAC_SECURE_DESKTOP=1',
      ].join('\n'),
    }),
    skipVerificationSuite: true,
  });
  assert.equal(unifiedResult.phases.length, 6, 'Unified convergence must execute all 6 phases');
  assert.ok(
    unifiedResult.phases
      .slice(0, 4)
      .every((p) => p.status === 'completed'),
    'First 4 operational phases (Delivery, Windows UAC, Pair/ADB/Elevate, OOBE) must complete cleanly'
  );
  assert.equal(unifiedResult.uacReport?.integrityLevel, 'High');
  assert.equal(unifiedResult.pipelineResult?.authorityLevel, 'root');
  assert.equal(unifiedRecorder.getState().deviceProvisioned, true);
  assert.equal(unifiedRecorder.getState().userSetupComplete, true);
  assert.ok(unifiedResult.convergenceScore >= 80, `Unified convergence score must be strong (${unifiedResult.convergenceScore})`);

  // 9. Parallel-Race & Smart Failover Transport Mesh + Failover Telemetry
  unifiedTransportMesh.resetTelemetryForTests();
  const failoverRes = await unifiedTransportMesh.executeWithMeshFailover('getprop ro.product.model', {
    customLanes: [
      {
        channelId: 'webusb_adb',
        execute: async () => ({
          ok: false,
          stdout: '',
          error: 'Simulated USB disconnect mid-session',
        }),
      },
      {
        channelId: 'host_bridge',
        execute: async (cmd) => ({
          ok: true,
          stdout: `Pixel_9_Pro (${cmd})`,
          transport: 'HOST_WS_LOOPBACK_8765',
        }),
      },
    ],
  });
  assert.equal(failoverRes.ok, true, 'Smart failover must recover when primary lane drops');
  assert.equal(failoverRes.failoverTriggered, true, 'failoverTriggered must be true when secondary lane handles execution');
  assert.equal(failoverRes.recoveredFromChannelId, 'webusb_adb');
  assert.equal(failoverRes.usedChannelId, 'host_bridge');
  assert.equal(unifiedTransportMesh.getSnapshot().failoverCount, 1);
  assert.equal(unifiedTransportMesh.getSnapshot().failoverHistory.length, 1);
  unifiedTransportMesh.resetTelemetryForTests();

  // 10. Universal WebUSB / WebADB / Fastboot Cross-Transport Delegation (runs without physical USB cable open)
  assert.equal(sharedWebUsbAdb.isConnected(), false, 'Physical WebUSB ADB must be disconnected in Node test harness');
  assert.equal(sharedWebUsbFastboot.isConnected(), false, 'Physical WebUSB Fastboot must be disconnected in Node test harness');
  registerUniversalAdbShellDelegate(async (cmd) => `DELEGATED_WS_BRIDGE:${cmd}`);
  registerUniversalFastbootDelegate(async (cmd) => ({
    status: 'OKAY',
    payload: `DELEGATED_HOST_FB:${cmd}`,
    infoMessages: [],
  }));
  const delegatedAdbOut = await sharedWebUsbAdb.shell('getprop ro.serialno');
  assert.equal(delegatedAdbOut, 'DELEGATED_WS_BRIDGE:getprop ro.serialno', 'sharedWebUsbAdb.shell must delegate over any live bridge when USB is closed');
  const delegatedFbOut = await sharedWebUsbFastboot.command('getvar:unlocked');
  assert.equal(delegatedFbOut.status, 'OKAY');
  assert.equal(delegatedFbOut.payload, 'DELEGATED_HOST_FB:getvar:unlocked', 'sharedWebUsbFastboot.command must delegate over any live bridge when USB is closed');

  // 11. Single-Prompt 6-Phase Bootstrapper (Mesh Race -> UAC -> Pair -> Enable ADB -> Elevate -> Verify)
  const spRecorder = createTestCommandRecorder();
  const spReport = await runSinglePromptUnifiedBootstrap({
    config: {
      usbAttachMode: 'skip_picker',
      privilegeGoal: 'root_and_admin',
      autoExitOobe: true,
      enableAdbFlags: true,
      includeHostUac: true,
      runFrontierAndForeman: true,
      packageName: 'com.powerstage.staging',
      setupPackage: 'com.google.android.setupwizard',
    },
    executor: spRecorder.execute,
    hostExecutor: async () => ({
      ok: true,
      output: [
        'PS_UAC_PLATFORM=Win32NT',
        'PS_UAC_USER=DEPOT\\Admin',
        'PS_UAC_HOST=CLEANROOM-01',
        'PS_UAC_IS_ADMIN=True',
        'PS_UAC_INTEGRITY_SID=S-1-16-12288',
        'PS_UAC_ENABLE_LUA=1',
        'PS_UAC_CONSENT_ADMIN=2',
        'PS_UAC_SECURE_DESKTOP=1',
      ].join('\n'),
    }),
  });
  assert.equal(spReport.ok, true, 'Single-prompt bootstrapper must complete cleanly');
  assert.equal(spReport.phases.length, 6, 'Single-prompt bootstrapper must track all 6 phases');
  assert.equal(spReport.authorityLevel, 'root');
  assert.equal(spRecorder.getState().deviceProvisioned, true);
  assert.equal(spRecorder.getState().userSetupComplete, true);

  // 12. Direct Command Actions Catalog (28 quick actions including lifecycle + IT core)
  assert.ok(DIRECT_COMMAND_ACTIONS.length >= 28, 'Direct command actions catalog must expose all quick actions');
  assert.ok(
    DIRECT_COMMAND_ACTIONS.some((a) => a.id === 'lifecycle_reset_provision'),
    'Direct command actions must include lifecycle_reset_provision'
  );
  assert.ok(
    DIRECT_COMMAND_ACTIONS.some((a) => a.id === 'open_it_breakthrough'),
    'Direct command actions must include open_it_breakthrough'
  );
  assert.ok(
    searchDirectCommandActions('uac').some((a) => a.id === 'audit_windows_uac'),
    'Direct command action search for "uac" must return UAC audit action'
  );

  // 13. UMCF-5 Device Interception, Priority Dispatch & P4 State Rollback
  const umcf = new PowerStageUMCFEngine(undefined, { mirrorToSystemStream: false, persistRules: false });
  umcf.setCommandDispatcher(async (cmd) => ({ ok: true, plane: 'adb', output: `DISPATCHED:${cmd}` }));
  const attached = umcf.registerManualDeviceTarget({
    label: 'Bench Pixel 9',
    serial: 'PIXEL9-001',
    channelId: 'host_bridge',
    targetPlane: 'adb',
  });
  assert.equal(attached.status, 'intercepted');
  const mutRes = await umcf.mutateInterceptedDevice({
    deviceId: attached.id,
    command: 'settings put global stay_on_while_plugged_in 3',
  });
  assert.equal(mutRes.ok, true);
  assert.ok(mutRes.output.includes('DISPATCHED:settings put global stay_on_while_plugged_in 3'));
  umcf.rollbackToLastStable();

  // 14. Per-Channel USB Debugging & ADB Auth Toggles across all 14 App Connection Possibilities
  for (const ch of CHANNEL_CATALOG) {
    const dbgOn = await unifiedConsoleBridge.toggleChannelUsbDebugging(ch.id, true);
    assert.equal(dbgOn.channelId, ch.id);
    assert.equal(dbgOn.enabled, true);

    const authOn = await unifiedConsoleBridge.toggleChannelAdbAuth(ch.id, true);
    assert.equal(authOn.channelId, ch.id);
    assert.equal(authOn.enabled, true);

    const snapAfterOn = unifiedConsoleBridge.getSnapshot();
    const laneAfterOn = unifiedTransportMesh.getSnapshot().lanes.find((l) => l.channelId === ch.id);
    assert.equal(snapAfterOn.channelToggleStates[ch.id].usbDebuggingEnabled, true);
    assert.equal(snapAfterOn.channelToggleStates[ch.id].adbAuthEnabled, true);
    assert.equal(laneAfterOn?.usbDebuggingEnabled, true);
    assert.equal(laneAfterOn?.adbAuthEnabled, true);

    const dbgOff = await unifiedConsoleBridge.toggleChannelUsbDebugging(ch.id, false);
    const authOff = await unifiedConsoleBridge.toggleChannelAdbAuth(ch.id, false);
    assert.equal(dbgOff.enabled, false);
    assert.equal(authOff.enabled, false);
  }

  // 15. Cross-Transport Liaison Capability Matrix & Pre-Wipe 6-Tap QR + 5-Stage Lifecycle
  for (const ch of CHANNEL_CATALOG) {
    assert.ok(
      TRANSPORT_CAPABILITY_MATRIX[ch.id],
      `TRANSPORT_CAPABILITY_MATRIX must cover channel ${ch.id}`
    );
  }
  const bridgeSnapForLiaison = unifiedConsoleBridge.getSnapshot();
  for (const partialCh of ['webusb_fastboot', 'webserial_at', 'webusb_universal', 'webhid', 'apple_usbmuxd'] as const) {
    const plan = resolveTransportLiaisonPlan(partialCh, bridgeSnapForLiaison);
    assert.equal(plan.originChannelId, partialCh);
    assert.ok(
      plan.recruitedHelpers.length > 0,
      `Partial channel ${partialCh} must automatically recruit companion helper channels`
    );
    assert.equal(plan.steps.length, 5, 'Liaison plan must cover all 5 lifecycle stages');
  }

  const lifecycleConfig = {
    originChannelId: 'webserial_at' as const,
    wipeVector: 'adb_testharness' as const,
    preserveEsim: true,
    wipeExternalMedia: true,
    enableAdbFlags: true,
    exitOobe: true,
    enrollDeviceOwnerAndGrants: true,
    applyOemProfile: true,
    deployMdmAndApkBundle: true,
    packageName: 'com.powerstage.staging',
    adminComponent: 'com.powerstage.staging/.PowerStageAdminReceiver',
    wifiSsid: 'DepotProvisioning',
    wifiPassword: 'ChangeMe123!',
    wifiSecurityType: 'WPA' as const,
    apkDownloadUrl: 'https://depot.internal/powerstage.apk',
    selectedOem: OEM_PROFILES[0],
  };

  const handoffBundle = buildPreWipeProvisionHandoffBundle(lifecycleConfig);
  const parsedQr = JSON.parse(handoffBundle.qrPayloadJson);
  assert.equal(
    parsedQr['android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME'],
    'com.powerstage.staging/.PowerStageAdminReceiver'
  );
  assert.equal(parsedQr['android.app.extra.PROVISIONING_WIFI_SSID'], 'DepotProvisioning');
  assert.ok(handoffBundle.hostScript.includes('dpm set-device-owner'));

  const umcfDepthBefore = sharedUmcfEngine.getHistoryDepth();
  const mockLifecycleExec = async (cmd: string) => {
    if (cmd.includes('sys.boot_completed')) return { ok: true, stdout: '1', transport: 'Host Bridge (:8765)' };
    if (cmd.includes('id')) return { ok: true, stdout: 'uid=2000(shell)', transport: 'Host Bridge (:8765)' };
    return { ok: true, stdout: 'Success', transport: 'Host Bridge (:8765)' };
  };

  const preWipeRes = await runPreWipeLifecycleStages(lifecycleConfig, {
    executor: mockLifecycleExec,
  });
  assert.equal(preWipeRes.ok, true, 'Pre-wipe stages 1-4 must succeed cleanly');
  assert.ok(preWipeRes.receiptSha256.length === 64, 'Reset SHA-256 receipt must be 64 hex chars');

  const postResetRes = await runPostResetProvisionStage(lifecycleConfig, preWipeRes.stages, {
    executor: mockLifecycleExec,
  });
  assert.equal(postResetRes.ok, true, 'Stage 5 post-reset provisioning must succeed');
  assert.equal(postResetRes.stages[4].status, 'completed');
  assert.ok(
    sharedUmcfEngine.getHistoryDepth() >= umcfDepthBefore,
    'sharedUmcfEngine must record checkpoint depth'
  );
  assert.ok(unifiedBenchSession.getSnapshot().recentMilestones.length > 0);

  // 16. Breakthrough 1: Zero-Install Browser-to-Silicon HAL Classifier
  const qcomCls = classifyUsbSiliconDescriptor({ vendorId: 0x05c6, productId: 0x9008 });
  assert.equal(qcomCls.siliconProtocol, 'qualcomm_edl_9008');
  const fbCls = classifyUsbSiliconDescriptor({
    vendorId: 0x18d1,
    productId: 0x4ee0,
    interfaces: [{ interfaceClass: 0xff, interfaceSubclass: 0x42, interfaceProtocol: 0x03 }],
  });
  assert.equal(fbCls.siliconProtocol, 'fastboot');
  const halSnap = await inspectSiliconHalSnapshot();
  assert.ok(halSnap.capabilities.length >= 6);

  // 17. Breakthrough 2: Reboot-Resilient Cross-Transport Liaison Watchdog
  rebootResilientWatchdog.armCheckpoint({
    originChannelId: 'webusb_fastboot',
    wipeVector: 'webusb_fastboot_erase',
    deviceLabel: 'Test Pixel 9',
  });
  let probeIdx = 0;
  rebootResilientWatchdog.setProbeExecutorForTests(async () => {
    probeIdx += 1;
    if (probeIdx === 1) return { ok: false, stdout: '' };
    return { ok: true, stdout: '1', channelId: 'host_bridge' };
  });
  const p1 = await rebootResilientWatchdog.probeRecoveryOnce();
  assert.equal(p1.recovered, false);
  const p2 = await rebootResilientWatchdog.probeRecoveryOnce();
  assert.equal(p2.recovered, true);
  assert.equal(p2.channelId, 'host_bridge');
  rebootResilientWatchdog.setProbeExecutorForTests(null);
  rebootResilientWatchdog.clearCheckpoint();

  // 18. Breakthrough 3: Deterministic State Convergence & Drift Guard
  const fakeDeviceProps: Record<string, string> = {
    'settings get global adb_enabled': '1',
    'settings get global device_provisioned': '0',
    'settings get secure user_setup_complete': '0',
    'settings get global stay_on_while_plugged_in': '3',
    'dpm list-owners': '',
    'pm path com.powerstage.staging': 'package:/data/app/base.apk',
  };
  const desiredPolicy = {
    packageName: 'com.powerstage.staging',
    adminComponent: 'com.powerstage.staging/.PowerStageAdminReceiver',
    requireAdbEnabled: true,
    requireDeviceProvisioned: true,
    requireUserSetupComplete: true,
    requireStayAwakePlugged: true,
    requireDeviceOwner: true,
    requirePackageInstalled: true,
  };
  const convExec = async (cmd: string) => {
    if (cmd.startsWith('settings put global device_provisioned 1')) {
      fakeDeviceProps['settings get global device_provisioned'] = '1';
      return { ok: true, stdout: '' };
    }
    if (cmd.startsWith('settings put secure user_setup_complete 1')) {
      fakeDeviceProps['settings get secure user_setup_complete'] = '1';
      return { ok: true, stdout: '' };
    }
    if (cmd.startsWith('dpm set-device-owner')) {
      fakeDeviceProps['dpm list-owners'] = 'com.powerstage.staging/.PowerStageAdminReceiver';
      return { ok: true, stdout: 'Success' };
    }
    return { ok: true, stdout: fakeDeviceProps[cmd] ?? '' };
  };
  const preDrift = await runStateDriftAudit(desiredPolicy, convExec);
  assert.equal(preDrift.driftedCount, 3, 'Must detect exact 3 drifted invariants before convergence');
  const postConv = await convergeDesiredDeviceState(desiredPolicy, convExec);
  assert.equal(postConv.allConverged, true, 'Idempotent convergence must bring all invariants to converged');
  assert.equal(postConv.remediatedCount, 3);

  // 19. Breakthrough 4: Cryptographic ECDSA P-256 Attestation Ledger & Tamper Verifier
  const dossier = await issueSignedComplianceDossier({ operatorLabel: 'QA Lab #1' });
  const okVerify = await verifyComplianceDossier(dossier);
  assert.equal(okVerify.valid, true, 'Freshly issued ECDSA P-256 dossier must pass verification');
  const tampered = structuredClone(dossier);
  tampered.payload.operatorLabel = 'Tampered Operator';
  const badVerify = await verifyComplianceDossier(tampered);
  assert.equal(badVerify.valid, false, 'Tampered dossier must fail cryptographic hash/signature check');

  // 20. Breakthrough 5: Closed-Loop Hardware & Crash Telemetry Diagnostician
  const diagParsed = analyzeDiagnosticTextForRootCauses(
    'claimInterface failed on port 5037\ndevice_provisioned=0\nFATAL SIGNAL 11 SIGSEGV tombstone_02'
  );
  assert.ok(diagParsed.findings.length >= 3, 'Diagnostician must match multi-domain failure signatures');
  const closedTriage = await runClosedLoopHardwareTriage({
    pastedLogText: 'device_provisioned=0',
    executor: async () => ({ ok: true, stdout: '0' }),
  });
  assert.ok(closedTriage.findings.length >= 1);
  const remRes = await executeClosedLoopRemediation(closedTriage.findings[0], async () => ({
    ok: true,
    stdout: '1',
  }));
  assert.equal(remRes.ok, true);

  console.log('PASS: All 20 test suites passed (Lifecycle, Cross-Transport Liaison, HAL, Watchdog, State Convergence, ECDSA Attestation, and Closed-Loop Triage).');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
