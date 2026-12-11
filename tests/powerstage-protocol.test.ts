/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Automated Protocol, Transport, Security & Playbook Integration Test Suite
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildAcousticWavBytes,
  computeCrc16Ccitt,
  decodeAcousticFskPcm,
  decodeAcousticWavArrayBuffer,
  synthesizeAcousticFskPcm,
} from '../src/utils/acousticFskCodec';
import {
  FRONTIER_CUSTOM_SCRIPTS,
  generatePhoenixSwarmScript,
} from '../src/utils/frontierScripts';
import {
  ENTERPRISE_ADMIN_TRUST_SCRIPTS,
  buildAuthorizedPermissionGrantCommands,
  buildLinuxUdevRulesScript,
  sanitizeAndroidPackageName,
} from '../src/utils/osPermissionProvisioner';
import {
  ALL_WORKSPACE_TOOLS,
  WORKSPACE_GROUPS,
  findGroupForTab,
  findToolEntry,
  resolveCanonicalTab,
  searchWorkspaceTools,
} from '../src/constants/workspaceCatalog';
import { FLOOR_PRESETS } from '../src/constants/floorPresets';
import {
  evaluatePlugAndFireMatch,
  sanitizePlugAndFireRule,
} from '../src/utils/plugAndFireRules';
import {
  appendRecordedStep,
  buildRecordedScriptBody,
} from '../src/utils/scriptMacroRecorder';
import {
  createLockStepChallenge,
  parseLockStepPayload,
  verifyLockStepMutualMatch,
} from '../src/utils/lockStepPairing';
import {
  buildPowerStageRpcEnvelope,
  POWERSTAGE_PROTOCOL_VERSION,
} from '../src/utils/nativeWebViewBridge';
import { sanitizeAdbSerialToken } from '../src/utils/transportSelection';
import {
  generateHostBridgeNodeScript,
  normalizeHostBridgeUrl,
} from '../src/utils/dualPlaneCommandBus';
import { httpToWsUrl } from '../src/utils/hostWebSocketClient';
import {
  buildExportableScriptFile,
  extractRunnableCustomScriptLines,
  sanitizeCustomScriptPayload,
} from '../src/utils/customScriptsStore';
import {
  generatePowerStageAgentBundle,
  generateCompanionProjectBundleScript,
} from '../src/data/powerstageAgentCode';
import {
  generateAndroidBackgroundServiceFiles,
  DEFAULT_BOOT_SERVICE_CONFIG,
} from '../src/data/androidBackgroundServiceCode';
import {
  evaluateSetupWizardSignals,
  parseEnabledAccessibilityServices,
  isAccessibilityComponentEnabled,
  buildMergedAccessibilityServicesValue,
  parseUiAutomatorNodes,
  inspectUiHierarchyForAccountLock,
  navigateOrExitSetupWizardViaAccessibility,
  sanitizeAndroidComponentName,
} from '../src/utils/setupWizardDetector';
import { sanitizeStagingPlaybookPayload } from '../src/services/firestoreSyncService';
import {
  assertPublicHttpsFqdnUrl,
  isPrivateOrBlockedIp,
  createSdkGatewayRouter,
} from '../server/sdkGatewayRouter';
import {
  CHANNEL_CATALOG,
  CONNECTION_TRACK_META,
  INTENDED_GOALS,
  getVerifiedLiveChannels,
  isChannelLiveVerified,
  normalizeChannelAlias,
  parseBridgeBuiltinCommand,
  resolveIntendedGoalDestination,
  resolveUnifiedCommandRoute,
  type UnifiedBridgeChannelInfo,
} from '../src/utils/unifiedConsoleBridge';

async function runSuite() {
  // 1. Native WebView RPC Envelope Contract
  const rpcEnvelope = buildPowerStageRpcEnvelope('native_webview', 'exec_adb_shell', {
    cmd: 'getprop ro.product.model',
  });
  assert.equal(rpcEnvelope.proto, POWERSTAGE_PROTOCOL_VERSION);
  assert.equal(rpcEnvelope.channel, 'native_webview');
  assert.equal(rpcEnvelope.op, 'exec_adb_shell');
  assert.ok(rpcEnvelope.nonce.length >= 16, 'RPC envelope must include high-entropy nonce');
  assert.equal(rpcEnvelope.payload.cmd, 'getprop ro.product.model');

  // 2. Host Bridge Script Generation & Hardening
  const hostScript = generateHostBridgeNodeScript('test-tok', 8765);
  assert.ok(hostScript.includes('X-PowerStage-Token'), 'Host bridge must enforce X-PowerStage-Token auth header');
  assert.ok(hostScript.includes('isAllowedBrowserOrigin'), 'Host bridge must enforce origin allowlist check');
  assert.ok(hostScript.includes('--self-adb'), 'Host bridge must support --self-adb loopback flag');
  assert.ok(hostScript.includes('timingSafeMatch'), 'Host bridge must use timing-safe token matching');

  // 3. Companion APK Gradle & CI Project Bundle Export
  const agentFiles = generatePowerStageAgentBundle({
    roomCode: 'PSLAB01',
    switchboardWsUrl: 'wss://bench.example.com/ws/switchboard',
    targetWizardPackage: 'com.google.android.setupwizard',
  });
  const bundleScript = generateCompanionProjectBundleScript(agentFiles);
  assert.ok(bundleScript.includes('app/build.gradle.kts'), 'Bundle must emit app/build.gradle.kts');
  assert.ok(
    bundleScript.includes('.github/workflows/build-powerstage-agent.yml'),
    'Bundle must emit GitHub Actions APK CI workflow'
  );
  assert.ok(
    bundleScript.includes('PowerStageLoopbackBridgeServer.kt'),
    'Bundle must emit PowerStageLoopbackBridgeServer.kt'
  );
  assert.ok(
    bundleScript.includes('PowerStageWebViewActivity.kt'),
    'Bundle must emit PowerStageWebViewActivity.kt'
  );

  // 4. ADB Serial Sanitization (-s <serial> Injection Protection)
  assert.equal(sanitizeAdbSerialToken('; rm -rf /'), '', 'Must reject shell metacharacters in ADB serial');
  assert.equal(sanitizeAdbSerialToken('R5CX12345;whoami'), '', 'Must reject semicolon chaining in ADB serial');
  assert.equal(sanitizeAdbSerialToken('R5CX12345 --extra'), '', 'Must reject whitespace/flags in ADB serial');
  assert.equal(sanitizeAdbSerialToken('R5CX12345'), 'R5CX12345', 'Must accept valid USB hardware serial');
  assert.equal(sanitizeAdbSerialToken('127.0.0.1:5555'), '127.0.0.1:5555', 'Must accept valid TCP/wireless ADB serial');

  // 5. Private IP & Carrier SM-DP+ SSRF Guards
  assert.equal(isPrivateOrBlockedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrBlockedIp('10.0.0.1'), true);
  assert.equal(isPrivateOrBlockedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrBlockedIp('192.168.1.50'), true);
  assert.equal(isPrivateOrBlockedIp('::1'), true);
  assert.equal(isPrivateOrBlockedIp('8.8.8.8'), false);

  await assert.rejects(
    () => assertPublicHttpsFqdnUrl('http://smdp.carrier.example.com/allocate'),
    /Only HTTPS/i,
    'Must reject non-HTTPS carrier SM-DP+ URLs'
  );
  await assert.rejects(
    () => assertPublicHttpsFqdnUrl('https://localhost/esim'),
    /local or non-public FQDN/i,
    'Must reject localhost SM-DP+ URLs'
  );
  await assert.rejects(
    () => assertPublicHttpsFqdnUrl('https://127.0.0.1/esim'),
    /Literal IP hosts are blocked/i,
    'Must reject literal loopback IP hosts'
  );
  await assert.rejects(
    () => assertPublicHttpsFqdnUrl('https://169.254.169.254/latest'),
    /Literal IP hosts are blocked/i,
    'Must reject cloud metadata IPv4 host'
  );
  await assert.rejects(
    () => assertPublicHttpsFqdnUrl('https://intranet.local/esim'),
    /local or non-public FQDN/i,
    'Must reject .local FQDNs'
  );
  await assert.rejects(
    () => assertPublicHttpsFqdnUrl('https://smdp.carrier.example.com:8443/allocate'),
    /standard HTTPS port 443/i,
    'Must reject non-443 HTTPS ports for carrier SM-DP+ proxy'
  );

  // Verify valid public HTTPS FQDN carrier SM-DP+ endpoint passes SSRF + DNS guards
  const originalLookup = dns.lookup;
  try {
    (dns as any).lookup = async (hostname: string) => {
      if (hostname === 'smdp.carrier.example.com') {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return [{ address: '127.0.0.1', family: 4 }];
    };
    const validParsed = await assertPublicHttpsFqdnUrl('https://smdp.carrier.example.com/allocate');
    assert.equal(validParsed.hostname, 'smdp.carrier.example.com');
    assert.equal(validParsed.protocol, 'https:');
  } finally {
    (dns as any).lookup = originalLookup;
  }

  // 6. SDK Gateway Router Contract & Route Coverage
  assert.equal(typeof createSdkGatewayRouter, 'function', 'sdkGatewayRouter must export createSdkGatewayRouter');
  const routerInstance = createSdkGatewayRouter();
  assert.ok(routerInstance && Array.isArray((routerInstance as any).stack), 'createSdkGatewayRouter must return Express router');

  const sdkRouterSrc = fs.readFileSync(path.resolve('./server/sdkGatewayRouter.ts'), 'utf8');
  assert.ok(sdkRouterSrc.includes("router.post('/android/emm/pubsub'"), 'Must define POST /android/emm/pubsub webhook');
  assert.ok(sdkRouterSrc.includes("router.get('/android/emm/events'"), 'Must define GET /android/emm/events SSE & snapshot endpoint');
  assert.ok(sdkRouterSrc.includes("router.post('/esim/allocate'"), 'Must define POST /esim/allocate SM-DP+ proxy');
  assert.ok(sdkRouterSrc.includes('batch_claim_devices'), 'Must implement ZTE batch_claim_devices workflow');
  assert.ok(sdkRouterSrc.includes('escapeHtmlSafe('), 'Must HTML-escape AMAPI signup callback output');

  // 7. Staging Playbook Sanitization & Boundary Enforcement
  const blankPlaybook = sanitizeStagingPlaybookPayload('uid_test', {
    id: 'pb_blank',
    name: '   ',
    description: 'Should reject',
    targetPlatform: 'android',
    category: 'custom',
    steps: [{ id: 's1', label: 'Ping', plane: 'adb', command: 'echo ok', stopOnError: true }],
    createdBy: 'Tester',
    updatedAtIso: '2026-12-02T00:00:00Z',
  });
  assert.equal(blankPlaybook, null, 'Playbook with blank name must be rejected');

  const oversizedSteps = Array.from({ length: 28 }, (_, i) => ({
    id: `step_${i + 1}`,
    label: `Step ${i + 1}`,
    plane: 'adb' as const,
    command: `echo step_${i + 1}`,
    stopOnError: true,
  }));
  const sanitizedPlaybook = sanitizeStagingPlaybookPayload('uid_test', {
    id: '../evil/playbook_id',
    name: 'Standard Depot Rollout',
    description: 'Verify & provision',
    targetPlatform: 'android',
    category: 'warehouse_staging',
    steps: oversizedSteps,
    createdBy: 'Bench Tech',
    updatedAtIso: '2026-12-02T00:00:00Z',
  });
  assert.ok(sanitizedPlaybook, 'Valid playbook must sanitize cleanly');
  assert.equal(sanitizedPlaybook!.steps.length, 20, 'Playbook steps array must be capped at 20 steps');
  assert.ok(/^[a-zA-Z0-9_\-]+$/.test(sanitizedPlaybook!.id), 'Poisoned playbook ID must be normalized');

  // 8. Setup Wizard State Detection (Multi-Signal Evaluator)
  const wizardActive = evaluateSetupWizardSignals({
    deviceProvisioned: '0',
    userSetupComplete: '0',
    setupWizardHasRun: '0',
    focusedWindowOutput: 'mCurrentFocus=Window{41a2 u0 com.google.android.setupwizard/com.google.android.setupwizard.SetupWizardActivity}',
    activePidOutput: 'com.google.android.setupwizard:2418',
  });
  assert.equal(wizardActive.state, 'setup_wizard', 'Must detect active Setup Wizard state');
  assert.equal(wizardActive.inSetupWizard, true);
  assert.equal(wizardActive.focusedPackage, 'com.google.android.setupwizard');
  assert.equal(wizardActive.recommendedAction, 'navigate_or_exit');
  assert.ok(wizardActive.confidence >= 90, 'Multi-signal active wizard confidence should be >= 90');

  const deferredActive = evaluateSetupWizardSignals({
    deviceProvisioned: '1',
    userSetupComplete: '1',
    setupWizardHasRun: '1',
    focusedWindowOutput: 'mCurrentFocus=Window{98b1 u0 com.google.android.setupwizard.deferred/com.google.android.setupwizard.deferred.DeferredSetupWizardActivity}',
    activePidOutput: '',
  });
  assert.equal(deferredActive.state, 'deferred_setup', 'Must detect deferred setup screen');
  assert.equal(deferredActive.inSetupWizard, true);
  assert.equal(deferredActive.recommendedAction, 'dismiss_deferred');

  const provisionedHome = evaluateSetupWizardSignals({
    deviceProvisioned: '1',
    userSetupComplete: '1',
    setupWizardHasRun: '1',
    focusedWindowOutput: 'mCurrentFocus=Window{12c0 u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}',
    activePidOutput: '',
  });
  assert.equal(provisionedHome.state, 'provisioned', 'Must detect provisioned Home launcher state');
  assert.equal(provisionedHome.inSetupWizard, false);
  assert.equal(provisionedHome.recommendedAction, 'none');

  // 9. Android Accessibility Permission Parsing, Non-Destructive Merging & Sanitization
  const existingServices = 'com.google.android.marvin.talkback/.TalkBackService';
  const targetSvc = 'com.powerstage.staging/.service.IntroScreenGuardAccessibilityService';
  const merged = buildMergedAccessibilityServicesValue(existingServices, targetSvc, true);
  const parsedMerged = parseEnabledAccessibilityServices(merged);
  assert.equal(parsedMerged.length, 2, 'Must preserve existing Accessibility services when adding PowerStage');
  assert.ok(
    isAccessibilityComponentEnabled(
      parsedMerged,
      'com.powerstage.staging/com.powerstage.staging.service.IntroScreenGuardAccessibilityService'
    ),
    'Must match normalized short vs full Accessibility component names'
  );
  const removed = buildMergedAccessibilityServicesValue(merged, targetSvc, false);
  assert.equal(removed, existingServices, 'Must cleanly remove target service while retaining existing services');
  assert.equal(
    sanitizeAndroidComponentName('com.evil;rm -rf /'),
    'com.powerstage.staging/.service.IntroScreenGuardAccessibilityService',
    'Must sanitize invalid Accessibility component strings'
  );

  // 10. Setup Wizard Accessibility UI Hierarchy Parsing (UiAutomator XML)
  const sampleTreeXml = `<?xml version="1.0" encoding="UTF-8"?>
  <hierarchy rotation="0">
    <node index="0" text="Welcome to Pixel" resource-id="" class="android.widget.TextView" package="com.google.android.setupwizard" clickable="false" enabled="true" bounds="[48,200][900,320]" />
    <node index="1" text="Next" resource-id="com.google.android.setupwizard:id/suc_navbar_next" class="android.widget.Button" package="com.google.android.setupwizard" clickable="true" enabled="true" bounds="[720,1800][1000,1920]" />
    <node index="2" text="Skip" resource-id="com.google.android.setupwizard:id/skip_button" class="android.widget.Button" package="com.google.android.setupwizard" clickable="true" enabled="true" bounds="[40,1800][280,1920]" />
    <node index="3" text="Skip" resource-id="disabled_btn" class="android.widget.Button" package="com.google.android.setupwizard" clickable="true" enabled="false" bounds="[0,0][100,100]" />
  </hierarchy>`;
  const nodes = parseUiAutomatorNodes(sampleTreeXml);
  assert.equal(nodes.length, 2, 'Must skip disabled buttons and non-actionable titles');
  assert.equal(nodes[0].text, 'Skip', 'Skip button should outrank Next when both are present');
  assert.equal(nodes[0].centerX, 160);
  assert.equal(nodes[0].centerY, 1860);

  // 10b. FRP & Google Account Verification Detect-and-Pause Guardrail
  const frpLockXml = `<?xml version="1.0" encoding="UTF-8"?>
  <hierarchy rotation="0">
    <node index="0" text="Verify your account" resource-id="com.google.android.gms:id/suc_layout_title" class="android.widget.TextView" package="com.google.android.gms" clickable="false" enabled="true" bounds="[48,200][900,320]" />
    <node index="1" text="This device was reset. To continue, sign in with a Google Account that was previously synced on this device." class="android.widget.TextView" package="com.google.android.gms" clickable="false" enabled="true" bounds="[48,340][900,480]" />
    <node index="2" text="Next" resource-id="com.google.android.gms:id/next_button" class="android.widget.Button" package="com.google.android.gms" clickable="true" enabled="true" bounds="[720,1800][1000,1920]" />
  </hierarchy>`;
  const frpGuard = inspectUiHierarchyForAccountLock(
    frpLockXml,
    'mCurrentFocus=Window{123 u0 com.google.android.gms/.auth.uiflows.minutemaid.MinuteMaidActivity}'
  );
  assert.equal(frpGuard.kind, 'mandatory_frp_lock', 'Mandatory FRP reset prompt must classify as mandatory_frp_lock');
  assert.equal(frpGuard.shouldPauseAutomation, true, 'Mandatory FRP screen must pause automation safely');

  const optionalSignInXml = `<?xml version="1.0" encoding="UTF-8"?>
  <hierarchy rotation="0">
    <node index="0" text="Sign in with your Google Account" class="android.widget.TextView" package="com.google.android.gms" clickable="false" enabled="true" bounds="[48,200][900,320]" />
    <node index="1" text="Skip" resource-id="com.google.android.gms:id/skip_button" class="android.widget.Button" package="com.google.android.gms" clickable="true" enabled="true" bounds="[40,1800][280,1920]" />
    <node index="2" text="Next" resource-id="com.google.android.gms:id/next_button" class="android.widget.Button" package="com.google.android.gms" clickable="true" enabled="true" bounds="[720,1800][1000,1920]" />
  </hierarchy>`;
  const optionalGuard = inspectUiHierarchyForAccountLock(
    optionalSignInXml,
    'mCurrentFocus=Window{456 u0 com.google.android.setupwizard/.SetupWizardActivity}'
  );
  assert.equal(optionalGuard.kind, 'optional_google_signin', 'Optional sign-in with Skip must classify as optional_google_signin');
  assert.equal(optionalGuard.shouldPauseAutomation, false, 'Optional sign-in with Skip may proceed');
  assert.equal(optionalGuard.hasSkipOrOfflineOption, true);

  const enterpriseVerifyXml = `<?xml version="1.0" encoding="UTF-8"?>
  <hierarchy rotation="0">
    <node index="0" text="This device belongs to your organization" class="android.widget.TextView" package="com.google.android.apps.work.oobconfig" clickable="false" enabled="true" bounds="[48,200][900,320]" />
  </hierarchy>`;
  const entGuard = inspectUiHierarchyForAccountLock(enterpriseVerifyXml);
  assert.equal(entGuard.kind, 'enterprise_account_verification');
  assert.equal(entGuard.shouldPauseAutomation, true);

  // Verify navigateOrExitSetupWizardViaAccessibility halts safely without tapping or forcing OOBE exit when FRP is shown
  const executedFrpCommands: string[] = [];
  const pausedNav = await navigateOrExitSetupWizardViaAccessibility({
    mode: 'auto',
    shellExecutor: async (cmd) => {
      executedFrpCommands.push(cmd);
      if (cmd.includes('device_provisioned') && cmd.startsWith('settings get')) {
        return { ok: true, stdout: '0' };
      }
      if (cmd.includes('user_setup_complete') && cmd.startsWith('settings get')) {
        return { ok: true, stdout: '0' };
      }
      if (cmd.includes('dumpsys window')) {
        return { ok: true, stdout: 'mCurrentFocus=Window{abc u0 com.google.android.gms/.auth.frp.FrpActivity}' };
      }
      if (cmd.includes('uiautomator dump')) {
        return { ok: true, stdout: frpLockXml };
      }
      return { ok: true, stdout: '' };
    },
  });
  assert.equal(pausedNav.ok, false);
  assert.equal(pausedNav.exitedSetupWizard, false);
  assert.equal(pausedNav.pausedForAccountVerification?.shouldPauseAutomation, true);
  assert.equal(pausedNav.stepsExecuted[0]?.action, 'paused_for_verification');
  assert.ok(
    !executedFrpCommands.some((c) => c.includes('settings put') || c.includes('input tap')),
    'FRP detect-and-pause guardrail must never tap UI or force device_provisioned=1 on FRP lock screens'
  );

  // 11. Native Kotlin Background Service & Agent Accessibility Code Generation
  const bootFiles = generateAndroidBackgroundServiceFiles(DEFAULT_BOOT_SERVICE_CONFIG);
  const detectorFile = bootFiles.find((f) => f.id === 'setup_wizard_detector');
  const permHelperFile = bootFiles.find((f) => f.id === 'accessibility_permission_helper');
  const a11yServiceFile = bootFiles.find((f) => f.id === 'accessibility_guard');
  const a11yXmlFile = bootFiles.find((f) => f.id === 'accessibility_xml');
  const manifestFile = bootFiles.find((f) => f.id === 'manifest');
  assert.ok(detectorFile?.code.includes('object SetupWizardDetector'), 'Must emit SetupWizardDetector.kt');
  assert.ok(
    permHelperFile?.code.includes('ACTION_ACCESSIBILITY_SETTINGS'),
    'Must emit AccessibilityPermissionHelper.kt with Settings.ACTION_ACCESSIBILITY_SETTINGS flow'
  );
  assert.ok(
    a11yServiceFile?.code.includes('AccessibilityNodeInfo.ACTION_CLICK') &&
      a11yServiceFile?.code.includes('GLOBAL_ACTION_HOME'),
    'IntroScreenGuardAccessibilityService.kt must support both node clicking and GLOBAL_ACTION_HOME exit'
  );
  assert.ok(
    a11yXmlFile?.code.includes('android:canRetrieveWindowContent="true"'),
    'Accessibility XML config must enable window content retrieval for UI traversal'
  );
  assert.ok(
    manifestFile?.code.includes('android.permission.BIND_ACCESSIBILITY_SERVICE'),
    'Manifest must declare BIND_ACCESSIBILITY_SERVICE'
  );
  assert.ok(
    agentFiles.some((f) => f.id === 'agent_accessibility_guard' && f.content.includes('class PowerStageAccessibilityService')),
    'PowerStage Agent APK bundle must include SetupWizardAccessibilityGuard.kt'
  );

  // 12. Unified Console Bridge Gate, Tracks, Alias Normalization & Intended Goal Routing
  assert.equal(CHANNEL_CATALOG.length, 14, 'Unified Console Bridge must unify all 14 connection channels');
  assert.deepEqual(
    CONNECTION_TRACK_META.map((t) => t.id),
    ['all', 'usb', 'local_host', 'wireless'],
    'Connection tracks must cover all, usb, local_host, and wireless'
  );
  assert.ok(
    CHANNEL_CATALOG.some((c) => c.track === 'usb') &&
      CHANNEL_CATALOG.some((c) => c.track === 'local_host') &&
      CHANNEL_CATALOG.some((c) => c.track === 'wireless'),
    'Every non-all track must map at least one channel in CHANNEL_CATALOG'
  );

  assert.equal(normalizeChannelAlias('host'), 'host_bridge');
  assert.equal(normalizeChannelAlias('8765'), 'host_bridge');
  assert.equal(normalizeChannelAlias('webview'), 'native_webview');
  assert.equal(normalizeChannelAlias('room'), 'switchboard_wss');
  assert.equal(normalizeChannelAlias('hs'), 'hotspot_tcp');
  assert.equal(normalizeChannelAlias('fb'), 'webusb_fastboot');
  assert.equal(normalizeChannelAlias('at'), 'webserial_at');
  assert.equal(normalizeChannelAlias('ios'), 'apple_usbmuxd');
  assert.equal(normalizeChannelAlias('aoa'), 'webusb_universal');
  assert.equal(normalizeChannelAlias('hid'), 'webhid');
  assert.equal(normalizeChannelAlias('adb'), 'webusb_adb');

  const parsedStatus = parseBridgeBuiltinCommand('bridge:status');
  assert.equal(parsedStatus.isBridgeBuiltin, true);
  assert.equal(parsedStatus.subcommand, 'status');

  const parsedSpaceConnect = parseBridgeBuiltinCommand('bridge connect serial');
  assert.equal(parsedSpaceConnect.isBridgeBuiltin, true);
  assert.equal(parsedSpaceConnect.subcommand, 'connect');
  assert.equal(parsedSpaceConnect.arg, 'serial');

  const parsedUse = parseBridgeBuiltinCommand('bridge:use webusb_adb');
  assert.equal(parsedUse.isBridgeBuiltin, true);
  assert.equal(parsedUse.subcommand, 'use');
  assert.equal(parsedUse.arg, 'webusb_adb');

  const hidRoute = resolveUnifiedCommandRoute('hid:probe', 'auto', 'host_bridge');
  assert.equal(hidRoute.targetPlane, 'hid');
  const universalRoute = resolveUnifiedCommandRoute('aoa:switch', 'auto', 'auto');
  assert.equal(universalRoute.targetPlane, 'universal');
  assert.equal(universalRoute.command, 'aoa switch');

  const explicitActiveRoute = resolveUnifiedCommandRoute('echo hello', 'auto', 'hotspot_tcp');
  assert.equal(explicitActiveRoute.targetPlane, 'hotspot', 'Active channel should guide plain shell commands');

  const overrideSignalRoute = resolveUnifiedCommandRoute('AT+CGMR', 'auto', 'hotspot_tcp');
  assert.equal(overrideSignalRoute.targetPlane, 'serial', 'Explicit AT+ signal must still route to serial over active hotspot channel');

  assert.equal(INTENDED_GOALS.length, 6, 'Intended goal selector must offer 6 clear operator goals');
  const androidSetupDest = resolveIntendedGoalDestination('setup_wizard_oobe', {
    activeChannel: 'webusb_adb',
    platform: 'android',
  });
  assert.equal(androidSetupDest.targetTab, 'staging');
  const iosSetupDest = resolveIntendedGoalDestination('setup_wizard_oobe', {
    activeChannel: 'apple_usbmuxd',
  });
  assert.equal(iosSetupDest.targetTab, 'apple-ios');
  assert.equal(iosSetupDest.recommendedPlatform, 'ios');
  const consoleDest = resolveIntendedGoalDestination('live_console');
  assert.equal(consoleDest.targetTab, 'command-console');
  const mdmAppleDest = resolveIntendedGoalDestination('enterprise_mdm', { platform: 'ios' });
  assert.equal(mdmAppleDest.targetTab, 'apple-ios');
  assert.equal(mdmAppleDest.recommendedPlatform, 'ios');

  assert.equal(isChannelLiveVerified({ status: 'connected' }), true);
  assert.equal(isChannelLiveVerified({ status: 'standby' }), false);
  assert.equal(isChannelLiveVerified({ status: 'ready' }), false);
  assert.equal(isChannelLiveVerified({ status: 'connecting' }), false);

  const mockChannels: UnifiedBridgeChannelInfo[] = [
    {
      ...CHANNEL_CATALOG[0],
      endpointSummary: 'usb',
      status: 'standby',
      statusText: 'Standby',
      detail: '',
      supportsConnect: true,
      supportsDisconnect: false,
      usbDebuggingEnabled: false,
      adbAuthEnabled: false,
    },
    {
      ...CHANNEL_CATALOG[1],
      endpointSummary: '127.0.0.1:8765',
      status: 'connected',
      statusText: 'Connected',
      detail: 'Alive',
      supportsConnect: true,
      supportsDisconnect: true,
      usbDebuggingEnabled: true,
      adbAuthEnabled: true,
    },
  ];
  const liveOnly = getVerifiedLiveChannels(mockChannels);
  assert.equal(liveOnly.length, 1);
  assert.equal(liveOnly[0].id, 'host_bridge');

  // 13. Host Bridge URL Normalization & Custom Script Store
  assert.equal(normalizeHostBridgeUrl('ws://127.0.0.1:8765'), 'http://127.0.0.1:8765');
  assert.equal(normalizeHostBridgeUrl('http://ws://127.0.0.1:8765'), 'http://127.0.0.1:8765');
  assert.equal(normalizeHostBridgeUrl('wss://tunnel.example.com/health'), 'https://tunnel.example.com');
  assert.equal(httpToWsUrl('http://ws://127.0.0.1:8765'), 'ws://127.0.0.1:8765');
  assert.equal(httpToWsUrl('https://tunnel.example.com'), 'wss://tunnel.example.com');

  const sanitizedScript = sanitizeCustomScriptPayload({
    name: '  Galaxy Setup Audit  ',
    target: 'adb_shell',
    description: 'Check setup state and launcher',
    body: '# comment line\ngetprop ro.product.model\nhost: adb devices -l\n// skip',
  });
  assert.ok(sanitizedScript, 'Valid custom script must sanitize cleanly');
  assert.deepEqual(
    extractRunnableCustomScriptLines(sanitizedScript!),
    ['adb: getprop ro.product.model', 'host: adb devices -l'],
    'Runnable script lines should inherit target default prefix unless already prefixed'
  );
  const exported = buildExportableScriptFile(sanitizedScript!);
  assert.equal(exported.filename, 'galaxy-setup-audit.sh');
  assert.ok(exported.content.startsWith('#!/system/bin/sh\n'), 'Android ADB script export must prepend sh shebang');

  // 14. Acoustic Air-Gap BFSK Modem DSP & Phoenix Swarm / Frontier Scripts
  const audibleMsg = 'ROOM:PSLAB01|TOKEN:f4e2d8';
  const audibleSynth = synthesizeAcousticFskPcm(audibleMsg, 'audible');
  assert.equal(audibleSynth.sampleRate, 44100);
  const audibleDecoded = decodeAcousticFskPcm(audibleSynth.samples, 'audible');
  assert.equal(audibleDecoded.ok, true, 'Audible BFSK frame must decode cleanly through Goertzel DSP');
  assert.equal(audibleDecoded.payload, audibleMsg);
  assert.equal(audibleDecoded.crcHex, audibleSynth.crcHex);

  const ultrasonicMsg = 'adb:settings get global device_provisioned';
  const ultraSynth = synthesizeAcousticFskPcm(ultrasonicMsg, 'ultrasonic');
  assert.equal(ultraSynth.sampleRate, 48000);
  const ultraDecoded = decodeAcousticFskPcm(ultraSynth.samples, 'ultrasonic');
  assert.equal(ultraDecoded.ok, true, 'Near-ultrasonic BFSK frame must decode cleanly through Goertzel DSP');
  assert.equal(ultraDecoded.payload, ultrasonicMsg);

  const wavBytes = buildAcousticWavBytes(audibleSynth.samples, audibleSynth.sampleRate);
  assert.equal(wavBytes.length, 44 + audibleSynth.samples.length * 2, 'WAV byte length must equal 44-byte header + 16-bit PCM samples');
  assert.equal(String.fromCharCode(...wavBytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wavBytes.slice(8, 12)), 'WAVE');

  const silentBuf = new Float32Array(22050);
  const silentRes = decodeAcousticFskPcm(silentBuf, 'audible');
  assert.equal(silentRes.ok, false, 'Silent buffer must reject cleanly without false positive CRC');
  assert.equal(computeCrc16Ccitt(new TextEncoder().encode('123456789')), 0x29b1, 'CRC-16-CCITT test vector must match standard 0x29B1');

  const swarmSource = generatePhoenixSwarmScript({
    token: 'test-token-123',
    switchboardWsUrl: 'wss://example.com/ws/switchboard',
    roomCode: 'swarm99',
    wifiPivot: true,
  });
  assert.ok(swarmSource.includes('wifiIpByHardwareSerial'), 'Phoenix Swarm must include USB->Wi-Fi pivot tracking');
  assert.ok(swarmSource.includes('appendLedger'), 'Phoenix Swarm must include SHA-256 hash-chained ledger');
  assert.ok(swarmSource.includes('goertzelSq'), 'Phoenix Swarm must embed Goertzel WAV decoder');
  assert.ok(swarmSource.includes('SWARM99'), 'Room code must be normalized uppercase in generated Swarm daemon');

  const tmpSwarmPath = path.join(os.tmpdir(), `phoenix-swarm-check-${Date.now()}.mjs`);
  fs.writeFileSync(tmpSwarmPath, swarmSource, 'utf8');
  try {
    execFileSync(process.execPath, ['--check', tmpSwarmPath], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpSwarmPath);
  }

  assert.equal(FRONTIER_CUSTOM_SCRIPTS.length, 3, 'Frontier Custom Scripts catalog must expose 3 ready-to-import recipes');
  for (const recipe of FRONTIER_CUSTOM_SCRIPTS) {
    const cleanRecipe = sanitizeCustomScriptPayload(recipe);
    assert.ok(cleanRecipe, `Frontier script ${recipe.id} must pass sanitizer`);
    assert.ok(extractRunnableCustomScriptLines(cleanRecipe!).length >= 3, `Frontier script ${recipe.id} must contain executable lines`);
  }

  // 15. 5-Group Workspace Catalog, Floor Presets, Plug-and-Fire, Tap-to-Record & Lock-Step Pairing
  assert.equal(WORKSPACE_GROUPS.length, 5, 'Workspace catalog must organize tools into exactly 5 Core Groups');
  assert.equal(FLOOR_PRESETS[0].defaultTab, 'staging', 'All Workbenches preset must point to valid staging TabKey');
  assert.equal(resolveCanonicalTab('single'), 'staging');
  assert.equal(resolveCanonicalTab('fleet'), 'bulk');
  assert.equal(resolveCanonicalTab('webadb'), 'unified-adb');
  for (const preset of FLOOR_PRESETS) {
    assert.ok(findToolEntry(preset.defaultTab as never), `Floor preset ${preset.id} defaultTab "${preset.defaultTab}" must exist in catalog`);
  }
  assert.ok(findToolEntry('wireless-mdns'), 'wireless-mdns must be registered in workspaceCatalog');
  assert.ok(findToolEntry('legal'), 'legal must be registered in workspaceCatalog');
  assert.ok(findToolEntry('playstore'), 'playstore must be registered in workspaceCatalog');
  assert.ok(ALL_WORKSPACE_TOOLS.length >= 45, 'Catalog must cover all core workspace tools');
  assert.equal(findGroupForTab('odin').id, 'hardware');
  assert.ok(searchWorkspaceTools('Odin').some((t) => t.id === 'odin'));

  // Plug-and-Fire Rules evaluation
  const pnfRule = sanitizePlugAndFireRule({
    id: 'rule-sam-1',
    name: 'Samsung Day-0 Auto',
    enabled: true,
    scriptId: 'frontier-zero-touch-phoenix',
    matchVendor: 'samsung',
    matchTransport: 'usb',
    matchSetupWizardOnly: true,
    cooldownSec: 60,
    runCount: 0,
    lastFiredAtBySerial: { OLD_SERIAL: 1_000_000 },
  });
  assert.ok(pnfRule, 'Plug-and-Fire rule should sanitize cleanly');
  const matchHit = evaluatePlugAndFireMatch(
    pnfRule!,
    { serial: 'R5CN12345', vendorOrModel: 'Samsung Galaxy S24', transport: 'usb', inSetupWizard: true },
    1_010_000
  );
  assert.equal(matchHit.matches, true, 'Matching Samsung USB OOBE attach must trigger rule');
  const cooldownBlock = evaluatePlugAndFireMatch(
    pnfRule!,
    { serial: 'OLD_SERIAL', vendorOrModel: 'Samsung Galaxy S24', transport: 'usb', inSetupWizard: true },
    1_010_000
  );
  assert.equal(cooldownBlock.matches, false, 'Rule within cooldown window must be suppressed');
  const vendorMiss = evaluatePlugAndFireMatch(
    pnfRule!,
    { serial: 'PIXEL99', vendorOrModel: 'Google Pixel 9', transport: 'usb', inSetupWizard: true },
    1_010_000
  );
  assert.equal(vendorMiss.matches, false, 'Mismatched vendor must not fire Samsung rule');

  // Tap-to-Record Custom Script Maker
  let recSteps = appendRecordedStep([], 'adb: input tap 540 1980', 10_000, 'Tap Next');
  recSteps = appendRecordedStep(recSteps, 'adb: settings put global device_provisioned 1', 12_200, 'Complete OOBE');
  const macroBody = buildRecordedScriptBody(recSteps, 'console_multi', 'Test Recording');
  assert.ok(macroBody.includes('adb: sleep 2'), 'Tap-to-Record should auto-insert wait guard when gap >= 1.5s');
  assert.ok(macroBody.includes('adb: input tap 540 1980'));
  assert.ok(macroBody.includes('adb: settings put global device_provisioned 1'));

  // 2-Second Acoustic + Optical Camera Lock-Step Pairing
  const lsChallenge = createLockStepChallenge('pslab99', 120, 'K9M4Z2', 1_700_000_000_000);
  const parsedLs = parseLockStepPayload(lsChallenge.wirePayload);
  assert.ok(parsedLs && parsedLs.roomCode === 'PSLAB99' && parsedLs.nonce === 'K9M4Z2');
  const lsOk = verifyLockStepMutualMatch(
    lsChallenge.wirePayload,
    lsChallenge.wirePayload,
    lsChallenge,
    1_700_000_050_000
  );
  assert.equal(lsOk.verified, true, 'Matching acoustic and optical Lock-Step payloads must verify');
  const lsMismatch = verifyLockStepMutualMatch(
    lsChallenge.wirePayload,
    'LS1|PSLAB99|WRONG1|1700000120',
    lsChallenge,
    1_700_000_050_000
  );
  assert.equal(lsMismatch.verified, false, 'Mismatched nonce between acoustic and optical channels must fail');

  // Phoenix Swarm embedded Plug-and-Fire rules syntax check
  const swarmWithAuto = generatePhoenixSwarmScript({
    token: 'tok-auto-1',
    switchboardWsUrl: 'wss://example.com/ws/switchboard',
    roomCode: 'AUTO77',
    wifiPivot: true,
    autoRules: [
      {
        name: 'Samsung Day-0 Auto',
        matchVendor: 'samsung',
        matchSetupWizardOnly: true,
        commands: ['getprop ro.product.model', 'settings put global device_provisioned 1'],
      },
    ],
  });
  assert.ok(swarmWithAuto.includes('PLUG_AND_FIRE_RULES'), 'Swarm script must embed PLUG_AND_FIRE_RULES');
  assert.ok(swarmWithAuto.includes('PLUG_AND_FIRE_EXECUTED'), 'Swarm script must log PLUG_AND_FIRE_EXECUTED to ledger');
  const tmpAutoSwarmPath = path.join(os.tmpdir(), `phoenix-swarm-auto-${Date.now()}.mjs`);
  fs.writeFileSync(tmpAutoSwarmPath, swarmWithAuto, 'utf8');
  try {
    execFileSync(process.execPath, ['--check', tmpAutoSwarmPath], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpAutoSwarmPath);
  }

  // 16. Official IT Admin Trust & OS Permission Provisioner tests
  assert.equal(
    sanitizeAndroidPackageName('com.company.kiosk; rm -rf /'),
    'com.company.kioskrmrf',
    'Sanitizer must strip shell metacharacters from Android package names'
  );
  const adminGrantCmds = buildAuthorizedPermissionGrantCommands({
    packageName: 'com.company.kiosk',
    deviceAdminComponent: 'com.company.kiosk/.AdminReceiver',
    enrollDeviceOwner: true,
    permissionIds: ['camera', 'usage_stats'],
  });
  assert.deepEqual(adminGrantCmds, [
    'dpm set-device-owner com.company.kiosk/.AdminReceiver',
    'pm grant com.company.kiosk android.permission.CAMERA',
    'appops set com.company.kiosk GET_USAGE_STATS allow',
  ]);
  const udevScript = buildLinuxUdevRulesScript();
  assert.ok(udevScript.includes('ATTR{idVendor}=="18d1"'), 'udev script must cover Google USB VID');
  assert.ok(udevScript.includes('ATTR{idVendor}=="04e8"'), 'udev script must cover Samsung USB VID');
  assert.equal(ENTERPRISE_ADMIN_TRUST_SCRIPTS.length, 5, 'Must expose 5 Admin Trust preset scripts including Windows UAC & Admin PowerShell');
  for (const preset of ENTERPRISE_ADMIN_TRUST_SCRIPTS) {
    const cleanPreset = sanitizeCustomScriptPayload(preset);
    assert.ok(cleanPreset, `Admin preset ${preset.id} must pass custom script sanitizer`);
    assert.ok(
      extractRunnableCustomScriptLines(cleanPreset!).length >= 3,
      `Admin preset ${preset.id} must have runnable commands`
    );
  }

  // 17. Offline WAV file decoder fallback tests
  const wavPayload = 'ROOM:WAV77|BRIDGE:8765';
  const wavSynthAud = synthesizeAcousticFskPcm(wavPayload, 'audible');
  const wavBytesAud = buildAcousticWavBytes(wavSynthAud.samples, wavSynthAud.sampleRate);
  const wavBufAud = wavBytesAud.buffer.slice(
    wavBytesAud.byteOffset,
    wavBytesAud.byteOffset + wavBytesAud.byteLength
  );
  const wavDecAud = decodeAcousticWavArrayBuffer(wavBufAud, 'audible');
  assert.equal(wavDecAud.ok, true, 'Audible WAV ArrayBuffer must decode cleanly');
  assert.equal(wavDecAud.payload, wavPayload);

  const wavSynthUlt = synthesizeAcousticFskPcm('ROOM:ULT99', 'ultrasonic');
  const wavBytesUlt = buildAcousticWavBytes(wavSynthUlt.samples, wavSynthUlt.sampleRate);
  const wavBufUlt = wavBytesUlt.buffer.slice(
    wavBytesUlt.byteOffset,
    wavBytesUlt.byteOffset + wavBytesUlt.byteLength
  );
  const wavDecUlt = decodeAcousticWavArrayBuffer(wavBufUlt, 'ultrasonic');
  assert.equal(wavDecUlt.ok, true, 'Ultrasonic WAV ArrayBuffer must decode cleanly');
  assert.equal(wavDecUlt.payload, 'ROOM:ULT99');

  const badWav = decodeAcousticWavArrayBuffer(new ArrayBuffer(12), 'audible');
  assert.equal(badWav.ok, false, 'Truncated WAV buffer must return ok=false');

  console.log('PASS: All PowerStage Pro protocol, 5-Group Catalog, Plug-and-Fire, Tap-to-Record, Lock-Step Pairing, Acoustic BFSK DSP & WAV, Phoenix Swarm, Admin Trust Provisioner, SSRF, SDK router & playbook tests passed.');
}

runSuite().catch((err) => {
  console.error('FAIL: PowerStage Pro protocol test suite failed:', err);
  process.exit(1);
});
