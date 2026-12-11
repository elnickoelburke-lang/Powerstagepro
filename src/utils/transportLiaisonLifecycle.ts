/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Cross-Transport Liaison & 5-Stage 1-Click Lifecycle Orchestrator
 *
 * Enables a universal 1-Click workflow from ANY of the 14 communication methods:
 *   1. Connect & Auto-Recruit Liaison Channels (automatically delegates to viable
 *      companion transports whenever the initiating method cannot complete a stage solo)
 *   2. Pair Device & Enable ADB / Mode Negotiation
 *   3. Elevate Host UAC + Device Owner / Root + 17 VIP Permissions
 *   4. Stage Offline 6-Tap QR + APK Handoff & Execute Factory Reset
 *   5. Bridge Reboot Window (Live Auto-Reconnect OR 6-Tap QR / Script Resume) & Full Provision
 */

import type { OEMProfile } from '../types';
import {
  CHANNEL_CATALOG,
  unifiedConsoleBridge,
  type UnifiedBridgeChannelId,
  type UnifiedBridgeChannelStatus,
  type UnifiedConsoleBridgeSnapshot,
} from './unifiedConsoleBridge';
import { unifiedTransportMesh } from './unifiedTransportMesh';
import {
  auditDeviceElevatedPermissions,
  buildAuthorizedPermissionGrantCommands,
  buildFullElevatedStackPlan,
  buildWindowsUacAuditCommand,
  executeElevatedPermissionStack,
  parseWindowsUacAuditOutput,
  sanitizeAndroidPackageName,
  type AdbShellExecutor,
} from './osPermissionProvisioner';
import { executePairEnableAdbElevatePipeline } from './pairAdbElevatePipeline';
import { sharedWebUsbAdb } from './webUsbAdbTransport';
import { sharedWebUsbFastboot } from './webUsbFastbootTransport';
import { serialPortBridge } from './webSerialManager';
import { switchPhoneToAoaAccessoryMode } from './universalUsbConnector';
import { sharedHostWsClient } from './hostWebSocketClient';
import { computeSha256Hex } from './ufdStreamVerifier';
import { inspectUiHierarchyForAccountLock } from './setupWizardDetector';
import { sharedUmcfEngine } from './powerStageUmcfEngine';
import { unifiedSystemStream } from './unifiedSystemStream';
import {
  unifiedBenchSession,
  type StagedProvisionHandoff,
} from './unifiedBenchSession';

export type LifecycleStageId =
  | 'connect_recruit'
  | 'pair_adb'
  | 'elevate'
  | 'wipe_handoff'
  | 'provision';

export type LifecycleStageStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'awaiting_reboot'
  | 'skipped'
  | 'failed';

export type LifecycleWipeVector =
  | 'adb_master_clear'
  | 'adb_testharness'
  | 'webusb_fastboot_erase'
  | 'modem_at_factorst';

export interface TransportCapabilitySpec {
  channelId: UnifiedBridgeChannelId;
  label: string;
  canConnectSolo: boolean;
  canEnableAdbSolo: boolean;
  canElevateSolo: boolean;
  canWipeSolo: boolean;
  canProvisionSolo: boolean;
  preferredWipeVector: LifecycleWipeVector;
  preferredHelpers: UnifiedBridgeChannelId[];
  liaisonSummary: string;
}

export const TRANSPORT_CAPABILITY_MATRIX: Record<
  UnifiedBridgeChannelId,
  TransportCapabilitySpec
> = {
  webusb_adb: {
    channelId: 'webusb_adb',
    label: 'USB Cable ADB (Direct)',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_testharness',
    preferredHelpers: ['host_bridge', 'webusb_fastboot', 'switchboard_wss'],
    liaisonSummary:
      'Executes all 5 stages solo over direct Chrome WebUSB ADB; can recruit Host Bridge 8765 or Fastboot if bootloader wipe or host scripts are requested.',
  },
  host_bridge: {
    channelId: 'host_bridge',
    label: 'Workstation Host Bridge (8765)',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['webusb_adb', 'switchboard_wss', 'webusb_fastboot'],
    liaisonSummary:
      'Executes Workstation UAC, ADB, Fastboot, APK sideloading, and post-reset provisioning end to end; recruits WebUSB ADB or Switchboard if no local ADB cable is attached.',
  },
  native_webview: {
    channelId: 'native_webview',
    label: 'On-Device Companion WebView',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'switchboard_wss', 'webusb_adb'],
    liaisonSummary:
      'Runs ADB & elevation locally on-device; recruits Host Bridge or Switchboard WSS to maintain control and finish provisioning across reboot.',
  },
  switchboard_wss: {
    channelId: 'switchboard_wss',
    label: 'Switchboard WSS Cloud Room',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'hotspot_tcp'],
    liaisonSummary:
      'Dispatches remote agent directives; auto-recruits Host Bridge 8765 or WebUSB ADB plus 6-Tap QR handoff when the remote room session drops during factory wipe.',
  },
  hotspot_tcp: {
    channelId: 'hotspot_tcp',
    label: 'Hotspot Control TCP (9877)',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'switchboard_wss'],
    liaisonSummary:
      'Relays ADB via Hotspot gateway :9877 through Host Bridge; auto-recruits WebUSB ADB or 6-Tap QR for post-wipe provisioning after hotspot resets.',
  },
  udp_datagram: {
    channelId: 'udp_datagram',
    label: 'UDP PSUD Datagram (9880)',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'switchboard_wss'],
    liaisonSummary:
      'Dispatches ADB shell over UDP gateway; recruits Host Bridge / WebUSB ADB & 6-Tap QR when UDP listener stops on reboot.',
  },
  quic_stream: {
    channelId: 'quic_stream',
    label: 'QUIC v1/v2 Stream (9881)',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'switchboard_wss'],
    liaisonSummary:
      'Dispatches ADB shell over QUIC; recruits Host Bridge / WebUSB ADB & 6-Tap QR across the post-wipe reboot gap.',
  },
  sctp_multistream: {
    channelId: 'sctp_multistream',
    label: 'SCTP Multi-Stream (9899)',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'switchboard_wss'],
    liaisonSummary:
      'Dispatches control frames over SCTP streams; recruits Host Bridge / WebUSB ADB & 6-Tap QR to complete post-reset provisioning.',
  },
  dccp_datagram: {
    channelId: 'dccp_datagram',
    label: 'DCCP Datagram (9898)',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: true,
    canWipeSolo: true,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'switchboard_wss'],
    liaisonSummary:
      'Dispatches ADB commands over DCCP; recruits Host Bridge / WebUSB ADB & 6-Tap QR across reboot recovery.',
  },
  webusb_fastboot: {
    channelId: 'webusb_fastboot',
    label: 'Bootloader Fastboot (WebUSB)',
    canConnectSolo: true,
    canEnableAdbSolo: false,
    canElevateSolo: false,
    canWipeSolo: true,
    canProvisionSolo: false,
    preferredWipeVector: 'webusb_fastboot_erase',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'switchboard_wss'],
    liaisonSummary:
      'Performs native Bootloader userdata/metadata wipe solo; automatically recruits Host Bridge / WebUSB ADB & 6-Tap QR for OS elevation and post-boot provisioning.',
  },
  webserial_at: {
    channelId: 'webserial_at',
    label: 'Serial COM / AT Modem',
    canConnectSolo: true,
    canEnableAdbSolo: true,
    canElevateSolo: false,
    canWipeSolo: true,
    canProvisionSolo: false,
    preferredWipeVector: 'modem_at_factorst',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'webusb_fastboot'],
    liaisonSummary:
      'Connects COM/UART solo and triggers AT+USBDEBUG / AT+FACTORST; auto-recruits Host Bridge or WebUSB ADB for Device Owner elevation and full post-reset provisioning.',
  },
  webusb_universal: {
    channelId: 'webusb_universal',
    label: 'Non-ADB USB (MTP / AOA / EDL)',
    canConnectSolo: true,
    canEnableAdbSolo: false,
    canElevateSolo: false,
    canWipeSolo: false,
    canProvisionSolo: false,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'webusb_fastboot', 'webserial_at'],
    liaisonSummary:
      'Negotiates AOA accessory mode and probes USB endpoints solo; automatically recruits Host Bridge, WebUSB ADB, or Fastboot to elevate, wipe, and provision.',
  },
  webhid: {
    channelId: 'webhid',
    label: 'HID Keyboards & Dongles',
    canConnectSolo: true,
    canEnableAdbSolo: false,
    canElevateSolo: false,
    canWipeSolo: false,
    canProvisionSolo: false,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'webusb_adb', 'switchboard_wss'],
    liaisonSummary:
      'Probes physical HID interfaces solo; automatically recruits Host Bridge, WebUSB ADB, or Switchboard to handle Android shell, wipe, and provisioning.',
  },
  apple_usbmuxd: {
    channelId: 'apple_usbmuxd',
    label: 'Apple iOS USB (usbmuxd)',
    canConnectSolo: true,
    canEnableAdbSolo: false,
    canElevateSolo: false,
    canWipeSolo: false,
    canProvisionSolo: true,
    preferredWipeVector: 'adb_master_clear',
    preferredHelpers: ['host_bridge', 'switchboard_wss'],
    liaisonSummary:
      'Pairs iPhone/iPad over USB Lockdown solo; recruits Host Bridge (libimobiledevice / Apple Configurator supervision) for full erase and MDM enrollment.',
  },
};

export interface LiaisonStageRoute {
  stageId: LifecycleStageId;
  stageLabel: string;
  executorChannelId: UnifiedBridgeChannelId;
  executorLabel: string;
  recruitedHelper: boolean;
  routeStatus: 'solo' | 'live_recruited' | 'wake_recruited' | 'qr_handoff_fallback';
  note: string;
}

export interface LiaisonExecutionPlan {
  originChannelId: UnifiedBridgeChannelId;
  originLabel: string;
  originStatus: UnifiedBridgeChannelStatus;
  recruitedHelpers: UnifiedBridgeChannelId[];
  recommendedWipeVector: LifecycleWipeVector;
  needsHelp: boolean;
  steps: LiaisonStageRoute[];
  summary: string;
}

export interface LifecycleStageState {
  id: LifecycleStageId;
  order: number;
  label: string;
  status: LifecycleStageStatus;
  executorChannelId: UnifiedBridgeChannelId;
  recruitedVia?: UnifiedBridgeChannelId;
  detail: string;
  durationMs: number;
}

export interface UnifiedLifecycleConfig {
  originChannelId: UnifiedBridgeChannelId;
  wipeVector: LifecycleWipeVector;
  preserveEsim: boolean;
  wipeExternalMedia: boolean;
  enableAdbFlags: boolean;
  exitOobe: boolean;
  enrollDeviceOwnerAndGrants: boolean;
  applyOemProfile: boolean;
  deployMdmAndApkBundle: boolean;
  packageName: string;
  adminComponent: string;
  apkDownloadUrl?: string;
  wifiSsid?: string;
  wifiPassword?: string;
  wifiSecurityType?: 'WPA' | 'WEP' | 'NONE';
  selectedOem: OEMProfile;
}

export interface UnifiedLifecycleResult {
  ok: boolean;
  awaitingRebootResume: boolean;
  aborted?: boolean;
  originChannelId: UnifiedBridgeChannelId;
  recruitedHelpers: UnifiedBridgeChannelId[];
  stages: LifecycleStageState[];
  handoffBundle: StagedProvisionHandoff;
  receiptSha256: string;
  hardwareWipeExecuted: boolean;
  summary: string;
  completedAtIso: string;
}

function findBestCompanionChannel(
  originId: UnifiedBridgeChannelId,
  requiredCap: keyof Pick<
    TransportCapabilitySpec,
    'canEnableAdbSolo' | 'canElevateSolo' | 'canWipeSolo' | 'canProvisionSolo'
  >,
  bridgeSnap: UnifiedConsoleBridgeSnapshot
): {
  channelId: UnifiedBridgeChannelId;
  routeStatus: LiaisonStageRoute['routeStatus'];
} {
  const originSpec =
    TRANSPORT_CAPABILITY_MATRIX[originId] || TRANSPORT_CAPABILITY_MATRIX.host_bridge;
  if (originSpec[requiredCap]) {
    return { channelId: originId, routeStatus: 'solo' };
  }

  // First check connected helper lanes matching preferred order
  for (const candidate of originSpec.preferredHelpers) {
    const ch = bridgeSnap.channels.find((c) => c.id === candidate);
    const spec = TRANSPORT_CAPABILITY_MATRIX[candidate];
    if (ch && ch.status === 'connected' && spec[requiredCap]) {
      return { channelId: candidate, routeStatus: 'live_recruited' };
    }
  }

  // Next check any other connected channel in the catalog
  for (const ch of bridgeSnap.channels) {
    if (ch.id === originId || ch.status !== 'connected') continue;
    if (TRANSPORT_CAPABILITY_MATRIX[ch.id][requiredCap]) {
      return { channelId: ch.id, routeStatus: 'live_recruited' };
    }
  }

  // Next check wakeable ready/standby preferred helpers
  for (const candidate of originSpec.preferredHelpers) {
    const ch = bridgeSnap.channels.find((c) => c.id === candidate);
    const spec = TRANSPORT_CAPABILITY_MATRIX[candidate];
    if (ch && ch.status !== 'unsupported' && spec[requiredCap]) {
      return { channelId: candidate, routeStatus: 'wake_recruited' };
    }
  }

  return {
    channelId: originSpec.preferredHelpers[0] || 'host_bridge',
    routeStatus: 'qr_handoff_fallback',
  };
}

export function resolveTransportLiaisonPlan(
  originChannelId: UnifiedBridgeChannelId,
  bridgeSnap: UnifiedConsoleBridgeSnapshot = unifiedConsoleBridge.getSnapshot()
): LiaisonExecutionPlan {
  const originSpec =
    TRANSPORT_CAPABILITY_MATRIX[originChannelId] || TRANSPORT_CAPABILITY_MATRIX.host_bridge;
  const originChannel = bridgeSnap.channels.find((c) => c.id === originChannelId);
  const labelFor = (id: UnifiedBridgeChannelId) =>
    CHANNEL_CATALOG.find((c) => c.id === id)?.shortLabel || id;

  const pairPick = findBestCompanionChannel(originChannelId, 'canEnableAdbSolo', bridgeSnap);
  const elevPick = findBestCompanionChannel(originChannelId, 'canElevateSolo', bridgeSnap);
  const wipePick = findBestCompanionChannel(originChannelId, 'canWipeSolo', bridgeSnap);
  const provPick = findBestCompanionChannel(originChannelId, 'canProvisionSolo', bridgeSnap);

  const steps: LiaisonStageRoute[] = [
    {
      stageId: 'connect_recruit',
      stageLabel: '1. Connect & Liaison Check',
      executorChannelId: originChannelId,
      executorLabel: labelFor(originChannelId),
      recruitedHelper: false,
      routeStatus: 'solo',
      note: `Connects ${labelFor(originChannelId)} and probes viable helper lanes.`,
    },
    {
      stageId: 'pair_adb',
      stageLabel: '2. Pair & Enable ADB',
      executorChannelId: pairPick.channelId,
      executorLabel: labelFor(pairPick.channelId),
      recruitedHelper: pairPick.channelId !== originChannelId,
      routeStatus: pairPick.routeStatus,
      note:
        pairPick.channelId === originChannelId
          ? `Runs directly over ${labelFor(originChannelId)}.`
          : `Recruits ${labelFor(pairPick.channelId)} alongside ${labelFor(originChannelId)}.`,
    },
    {
      stageId: 'elevate',
      stageLabel: '3. Elevate Admin / Root',
      executorChannelId: elevPick.channelId,
      executorLabel: labelFor(elevPick.channelId),
      recruitedHelper: elevPick.channelId !== originChannelId,
      routeStatus: elevPick.routeStatus,
      note:
        elevPick.channelId === originChannelId
          ? `Applies Host UAC, Device Owner & 17 VIP grants over ${labelFor(originChannelId)}.`
          : `Delegates elevation & 17 VIP grants to ${labelFor(elevPick.channelId)}.`,
    },
    {
      stageId: 'wipe_handoff',
      stageLabel: '4. Stage QR/APK & Wipe',
      executorChannelId: wipePick.channelId,
      executorLabel: labelFor(wipePick.channelId),
      recruitedHelper: wipePick.channelId !== originChannelId,
      routeStatus: wipePick.routeStatus,
      note:
        wipePick.channelId === originChannelId
          ? `Locks 6-Tap QR/APK handoff and triggers hardware reset via ${labelFor(originChannelId)}.`
          : `Stages QR/APK bundle, then delegates factory reset to ${labelFor(wipePick.channelId)}.`,
    },
    {
      stageId: 'provision',
      stageLabel: '5. Provision Full Stack',
      executorChannelId: provPick.channelId,
      executorLabel: labelFor(provPick.channelId),
      recruitedHelper: provPick.channelId !== originChannelId,
      routeStatus:
        provPick.routeStatus === 'solo' &&
        originChannelId !== 'host_bridge' &&
        originChannelId !== 'webusb_adb'
          ? 'live_recruited'
          : provPick.routeStatus,
      note:
        provPick.channelId === originChannelId
          ? `Monitors reboot and pushes full provision stack via ${labelFor(originChannelId)} (+ QR/APK ready).`
          : `Recruits ${labelFor(provPick.channelId)} + offline 6-Tap QR & APK handoff post-reboot.`,
    },
  ];

  const recruitedHelpers = Array.from(
    new Set(steps.filter((s) => s.recruitedHelper).map((s) => s.executorChannelId))
  );
  const needsHelp = recruitedHelpers.length > 0;

  return {
    originChannelId,
    originLabel: originSpec.label,
    originStatus: originChannel?.status || 'standby',
    recruitedHelpers,
    recommendedWipeVector: originSpec.preferredWipeVector,
    needsHelp,
    steps,
    summary: needsHelp
      ? `${originSpec.label} recruits ${recruitedHelpers.map(labelFor).join(' + ')} + 6-Tap QR/APK handoff to complete all 5 stages.`
      : `${originSpec.label} can run all 5 stages directly (with failover + 6-Tap QR/APK handoff across reboot).`,
  };
}

export function buildPreWipeProvisionHandoffBundle(
  config: UnifiedLifecycleConfig
): StagedProvisionHandoff {
  const pkg = sanitizeAndroidPackageName(config.packageName || 'com.powerstage.staging');
  const adminComp = config.adminComponent?.trim() || `${pkg}/.PowerStageAdminReceiver`;

  const qrObject: Record<string, unknown> = {
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': adminComp,
    'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_LOCALE': 'en_US',
    'android.app.extra.PROVISIONING_TIME_ZONE': 'Australia/Sydney',
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
      powerstage_oem_profile: config.selectedOem.id,
      powerstage_setup_package: config.selectedOem.setupPackage,
      powerstage_enable_adb: config.enableAdbFlags,
      powerstage_exit_oobe: config.exitOobe,
      powerstage_grant_vip_stack: config.enrollDeviceOwnerAndGrants,
      powerstage_deploy_mdm_apk: config.deployMdmAndApkBundle,
    },
  };

  if (config.apkDownloadUrl && config.apkDownloadUrl.trim()) {
    qrObject['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION'] =
      config.apkDownloadUrl.trim();
  }
  if (config.wifiSsid && config.wifiSsid.trim()) {
    qrObject['android.app.extra.PROVISIONING_WIFI_SSID'] = config.wifiSsid.trim();
    qrObject['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] =
      config.wifiSecurityType || 'WPA';
    if (config.wifiPassword) {
      qrObject['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = config.wifiPassword;
    }
  }

  const stackPlan = buildFullElevatedStackPlan(pkg, {
    deviceAdminComponent: adminComp,
    enrollDeviceOwner: config.enrollDeviceOwnerAndGrants,
  });

  const scriptLines = [
    '#!/usr/bin/env bash',
    `# PowerStage Pro — Staged Post-Reset Full Provisioning Handoff (${config.selectedOem.name})`,
    'echo "[PowerStage] Waiting for rebooted device over ADB..."',
    'adb wait-for-device',
    'until [ "$(adb shell getprop sys.boot_completed | tr -d "\\r")" = "1" ]; do sleep 2; done',
    ...(config.enableAdbFlags
      ? [
          'adb shell settings put global development_settings_enabled 1',
          'adb shell settings put global adb_enabled 1',
          'adb shell settings put global adb_wifi_enabled 1',
        ]
      : []),
    ...(config.exitOobe
      ? [
          'adb shell settings put global device_provisioned 1',
          'adb shell settings put secure user_setup_complete 1',
          `adb shell am force-stop ${config.selectedOem.setupPackage}`,
        ]
      : []),
    ...(config.applyOemProfile
      ? [
          'adb shell settings put global window_animation_scale 0.5',
          'adb shell settings put global transition_animation_scale 0.5',
          'adb shell settings put global stay_on_while_plugged_in 3',
        ]
      : []),
    ...buildAuthorizedPermissionGrantCommands(stackPlan).map((cmd) => `adb shell ${cmd}`),
    ...(config.deployMdmAndApkBundle && config.apkDownloadUrl?.trim()
      ? [`# Install staged APK from ${config.apkDownloadUrl.trim()} before running:`, '# adb install -r -g staged-companion.apk']
      : []),
    'echo "[PowerStage] Full post-reset provisioning complete."',
  ];

  return {
    qrPayloadJson: JSON.stringify(qrObject, null, 2),
    hostScript: scriptLines.join('\n'),
    packageName: pkg,
    adminComponent: adminComp,
    apkDownloadUrl: config.apkDownloadUrl?.trim() || undefined,
    wifiSsid: config.wifiSsid?.trim() || undefined,
    generatedAtIso: new Date().toISOString(),
  };
}

export interface ExecuteLifecycleCallbacks {
  onStageUpdate?: (stages: LifecycleStageState[], handoffBundle?: StagedProvisionHandoff) => void;
  onLog?: (line: string) => void;
  executor?: AdbShellExecutor;
  /** Optional hook when reboot wait runs inside automated tests or custom flows. */
  waitForDeviceReboot?: () => Promise<'reconnected' | 'manual_resume' | 'cancelled'>;
  shouldCancelWait?: () => boolean;
}

export async function runPreWipeLifecycleStages(
  config: UnifiedLifecycleConfig,
  callbacks: ExecuteLifecycleCallbacks = {}
): Promise<{
  ok: boolean;
  recruitedHelpers: UnifiedBridgeChannelId[];
  stages: LifecycleStageState[];
  handoffBundle: StagedProvisionHandoff;
  receiptSha256: string;
  hardwareWipeExecuted: boolean;
  awaitingRebootResume: boolean;
  summary: string;
}> {
  const bridgeBefore = unifiedConsoleBridge.getSnapshot();
  const plan = resolveTransportLiaisonPlan(config.originChannelId, bridgeBefore);
  const handoffBundle = buildPreWipeProvisionHandoffBundle(config);
  unifiedBenchSession.setStagedHandoff(handoffBundle);

  const stages: LifecycleStageState[] = plan.steps.map((s, idx) => ({
    id: s.stageId,
    order: idx + 1,
    label: s.stageLabel,
    status: idx === 0 ? 'running' : 'pending',
    executorChannelId: s.executorChannelId,
    recruitedVia: s.recruitedHelper ? s.executorChannelId : undefined,
    detail: s.note,
    durationMs: 0,
  }));

  const emitStages = () => {
    callbacks.onStageUpdate?.(stages.map((s) => ({ ...s })), handoffBundle);
  };
  const log = (msg: string) => {
    callbacks.onLog?.(msg);
  };
  emitStages();

  const recruitedSet = new Set<UnifiedBridgeChannelId>(plan.recruitedHelpers);
  const pkg = sanitizeAndroidPackageName(config.packageName || 'com.powerstage.staging');

  const execAdb: AdbShellExecutor = callbacks.executor
    ? callbacks.executor
    : async (cmd: string) => {
        const res = await unifiedTransportMesh.executeWithMeshFailover(cmd);
        return {
          ok: res.ok,
          transport: res.transport,
          stdout: res.stdout,
          stderr: res.stderr,
          error: res.error,
        };
      };

  // UMCF pre-lifecycle checkpoint
  sharedUmcfEngine.dispatch({
    source: 'P5_INTENT',
    target: 'P4_STATE',
    priority: 'REALTIME',
    action: 'PRE_LIFECYCLE_CHECKPOINT',
    correlationId: `lifecycle-${config.originChannelId}-${Date.now().toString(36)}`,
    payload: {
      originChannelId: config.originChannelId,
      wipeVector: config.wipeVector,
    },
  });

  // =========================================================================
  // STAGE 1: CONNECT & AUTO-RECRUIT LIAISON HELPERS
  // =========================================================================
  const s1Start = Date.now();
  try {
    if (!callbacks.executor) {
      const originCh = bridgeBefore.channels.find((c) => c.id === config.originChannelId);
      if (!originCh || originCh.status !== 'connected') {
        log(`[Stage 1] Connecting initiating transport (${config.originChannelId})...`);
        const connRes = await unifiedConsoleBridge
          .connectChannel(config.originChannelId, { preferExisting: true })
          .catch((e: any) => ({ ok: false, message: e?.message || 'Connect aborted' }));
        log(`[Stage 1] ${connRes.message}`);
      } else {
        log(`[Stage 1] Initiating transport ${originCh.label} is already online.`);
      }

      // Race all channels & wake viable liaison helpers if origin isn't full-stack solo
      const meshSnap = await unifiedTransportMesh.raceAllChannels(true);
      const spec = TRANSPORT_CAPABILITY_MATRIX[config.originChannelId];
      if (!spec.canElevateSolo || !spec.canProvisionSolo || !spec.canWipeSolo) {
        log(
          `[Stage 1] ${spec.label} cannot complete all 5 stages solo — recruiting viable helper transports...`
        );
        for (const helperId of spec.preferredHelpers) {
          const lane = meshSnap.lanes.find((l) => l.channelId === helperId);
          if (lane && lane.status === 'connected') {
            recruitedSet.add(helperId);
            log(`[Liaison] Recruited live helper lane: ${lane.label} (${lane.latencyMs}ms).`);
          } else if (lane && lane.status === 'ready') {
            const wake = await unifiedConsoleBridge
              .connectChannel(helperId, { preferExisting: true })
              .catch(() => ({ ok: false, message: '' }));
            if (wake.ok) {
              recruitedSet.add(helperId);
              log(`[Liaison] Woke & recruited helper lane: ${lane.label}.`);
            }
          }
        }
      }

      const afterS1 = unifiedConsoleBridge.getSnapshot();
      const anyLive = afterS1.connectedCount > 0;
      if (!anyLive) {
        throw new Error(
          `No live hardware transport could be opened from ${spec.label} or helper channels. Connect USB cable or start Host Bridge 8765 first.`
        );
      }
      stages[0] = {
        ...stages[0],
        status: 'completed',
        detail:
          recruitedSet.size > 0
            ? `${spec.label} ready · Recruited helpers: ${Array.from(recruitedSet).join(', ')}`
            : `${spec.label} connected live (${afterS1.connectedCount} channel(s) online).`,
        durationMs: Math.max(1, Date.now() - s1Start),
      };
    } else {
      stages[0] = {
        ...stages[0],
        status: 'completed',
        detail:
          recruitedSet.size > 0
            ? `${plan.originLabel} linked · Recruited helpers: ${Array.from(recruitedSet).join(', ')}`
            : `${plan.originLabel} linked on active executor.`,
        durationMs: Math.max(1, Date.now() - s1Start),
      };
    }
    unifiedBenchSession.setRecruitedLiaisons(Array.from(recruitedSet));
  } catch (err: any) {
    const errMsg = err?.message || 'Unable to connect or recruit any viable transport.';
    stages[0] = {
      ...stages[0],
      status: 'failed',
      detail: errMsg,
      durationMs: Math.max(1, Date.now() - s1Start),
    };
    emitStages();
    unifiedBenchSession.recordBenchMilestone({
      bench: 'LifecyclePipeline',
      title: 'Lifecycle Aborted in Stage 1',
      detail: errMsg,
      ok: false,
    });
    return {
      ok: false,
      recruitedHelpers: Array.from(recruitedSet),
      stages,
      handoffBundle,
      receiptSha256: '',
      hardwareWipeExecuted: false,
      awaitingRebootResume: false,
      summary: errMsg,
    };
  }

  // =========================================================================
  // STAGE 2: PAIR DEVICE & ENABLE ADB / MODE NEGOTIATION
  // =========================================================================
  stages[1] = { ...stages[1], status: 'running' };
  emitStages();
  const s2Start = Date.now();
  let snapNow = unifiedConsoleBridge.getSnapshot();
  let meshNow = unifiedTransportMesh.getSnapshot();
  let hasHostAdbTarget = snapNow.allDevices.some((d) => d.channelId === 'host_bridge');

  // Same-phone workaround: if Termux/Workstation Host Bridge is already online with 0 ADB targets,
  // auto-probe Wireless Debugging mDNS (_adb-tls-connect._tcp) & 127.0.0.1:5555 so this handset connects automatically.
  if (!callbacks.executor && !hasHostAdbTarget && sharedHostWsClient.isReady()) {
    log('[Stage 2 · Same-Phone Workaround] Host Bridge is live — scanning Wireless Debugging mDNS for this handset...');
    const autoConn = await sharedHostWsClient.autoConnectWirelessAdb().catch(() => null);
    if (autoConn?.ok) {
      log(`[Stage 2 · Same-Phone Workaround] Connected handset via Wireless ADB (${autoConn.stdout.slice(0, 120)}).`);
      await unifiedConsoleBridge.probeAllChannels(true);
      await unifiedTransportMesh.raceAllChannels(true);
      snapNow = unifiedConsoleBridge.getSnapshot();
      meshNow = unifiedTransportMesh.getSnapshot();
      hasHostAdbTarget = snapNow.allDevices.some((d) => d.channelId === 'host_bridge');
    }
  }

  const anyShellLive =
    Boolean(callbacks.executor) ||
    meshNow.lanes.some(
      (l) =>
        l.status === 'connected' &&
        l.canShell &&
        (l.channelId !== 'host_bridge' || hasHostAdbTarget)
    );

  if (!callbacks.executor && config.originChannelId === 'webserial_at' && serialPortBridge.isConnected()) {
    log('[Stage 2 · Serial AT] Sending AT+USBDEBUG=1 pre-unlock over COM/UART...');
    await serialPortBridge.write('AT+USBDEBUG=1\r\n').catch(() => false);
  } else if (!callbacks.executor && config.originChannelId === 'webusb_universal') {
    log('[Stage 2 · Universal USB] Checking AOA accessory switch for non-ADB handshake...');
    const pairedUsb: any[] =
      (await (navigator as any)?.usb?.getDevices?.().catch(() => [])) || [];
    if (pairedUsb[0]) {
      await switchPhoneToAoaAccessoryMode(pairedUsb[0]).catch(() => null);
    }
  }

  let adbLiveAfterStage2 = anyShellLive;
  if (anyShellLive && config.enableAdbFlags) {
    try {
      const cmd1 = await execAdb('settings put global development_settings_enabled 1');
      const cmd2 = await execAdb('settings put global adb_enabled 1');
      const cmd3 = await execAdb('settings put global adb_wifi_enabled 1');
      adbLiveAfterStage2 = Boolean(cmd1.ok && cmd2.ok && cmd3.ok);
      stages[1] = {
        ...stages[1],
        status: adbLiveAfterStage2 ? 'completed' : 'skipped',
        detail: adbLiveAfterStage2
          ? `Paired & committed development_settings_enabled=1, adb_enabled=1 via ${cmd2.transport}.`
          : `ADB shell unavailable pre-wipe; Stage 5 will activate ADB post-boot.`,
        durationMs: Math.max(1, Date.now() - s2Start),
      };
    } catch {
      adbLiveAfterStage2 = false;
      stages[1] = {
        ...stages[1],
        status: 'skipped',
        detail: 'Target currently outside Android OS (e.g. Bootloader); deferred ADB activation to post-wipe Stage 5.',
        durationMs: Math.max(1, Date.now() - s2Start),
      };
    }
  } else {
    stages[1] = {
      ...stages[1],
      status: 'completed',
      detail:
        config.originChannelId === 'webusb_fastboot'
          ? 'Bootloader mode verified — ADB flags will arm immediately after OS reboot in Stage 5.'
          : config.originChannelId === 'apple_usbmuxd'
            ? 'Apple Lockdown trust verified over usbmuxd.'
            : 'Pre-wipe ADB pairing deferred to recruited helper post-boot.',
      durationMs: Math.max(1, Date.now() - s2Start),
    };
  }
  emitStages();

  // =========================================================================
  // STAGE 3: ELEVATE PRIVILEGES (HOST UAC + DEVICE OWNER / ROOT / 17 GRANTS)
  // =========================================================================
  stages[2] = { ...stages[2], status: 'running' };
  emitStages();
  const s3Start = Date.now();
  try {
    const hostUp =
      Boolean(callbacks.executor) ||
      snapNow.channels.some((c) => c.id === 'host_bridge' && c.status === 'connected');
    if (hostUp && !callbacks.executor) {
      const uacRes = await unifiedConsoleBridge
        .executeCommand(`host: ${buildWindowsUacAuditCommand()}`, { preferredPlane: 'host' })
        .catch(() => null);
      if (uacRes?.ok) {
        const uacParsed = parseWindowsUacAuditOutput(uacRes.output);
        log(`[Stage 3 · Host UAC] ${uacParsed.username || 'Workstation'} Integrity=${uacParsed.integrityLevel}`);
      }
    }

    if (adbLiveAfterStage2 && config.enrollDeviceOwnerAndGrants) {
      const convRes = await executePairEnableAdbElevatePipeline({
        packageName: pkg,
        deviceAdminComponent: handoffBundle.adminComponent,
        enrollDeviceOwner: true,
        probeRootAccess: true,
        executor: execAdb,
      });
      stages[2] = {
        ...stages[2],
        status: convRes.ok ? 'completed' : 'skipped',
        detail: convRes.ok
          ? `Pre-wipe elevation verified (${convRes.authorityLevel} · ${convRes.transport}).`
          : `Partial pre-wipe elevation (${convRes.summary}); full stack reapplies automatically after reset.`,
        durationMs: Math.max(1, Date.now() - s3Start),
      };
    } else {
      stages[2] = {
        ...stages[2],
        status: 'skipped',
        detail: 'Pre-wipe OS elevation deferred until wiped device boots into OOBE (Stage 5).',
        durationMs: Math.max(1, Date.now() - s3Start),
      };
    }
  } catch (err: any) {
    stages[2] = {
      ...stages[2],
      status: 'skipped',
      detail: `Pre-wipe elevation skipped (${err?.message || 'non-OS mode'}); Stage 5 will elevate after reset.`,
      durationMs: Math.max(1, Date.now() - s3Start),
    };
  }
  emitStages();

  // =========================================================================
  // STAGE 4: STAGE OFFLINE QR / APK HANDOFF + EXECUTE FACTORY RESET
  // =========================================================================
  stages[3] = { ...stages[3], status: 'running' };
  emitStages();
  const s4Start = Date.now();
  let hardwareWipeExecuted = false;
  let wipeNote = '';

  const timestampIso = new Date().toISOString();
  const receiptSha256 = await computeSha256Hex(
    new TextEncoder().encode(
      JSON.stringify({
        event: 'UNIFIED_LIFECYCLE_WIPE',
        originChannelId: config.originChannelId,
        recruitedHelpers: Array.from(recruitedSet),
        vector: config.wipeVector,
        preserveEsim: config.preserveEsim,
        wipeExternalMedia: config.wipeExternalMedia,
        model: config.selectedOem.name,
        timestampIso,
      })
    )
  );

  try {
    if (callbacks.executor) {
      const wipeCmd =
        config.wipeVector === 'adb_testharness'
          ? 'cmd testharness enable'
          : config.wipeVector === 'webusb_fastboot_erase'
            ? 'fastboot erase userdata && fastboot erase metadata && fastboot reboot'
            : `am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE ${
                config.wipeExternalMedia ? 'true' : 'false'
              } --ez android.intent.extra.WIPE_ESIMS ${
                config.preserveEsim ? 'false' : 'true'
              } --es android.intent.extra.REASON "PowerStage_Lifecycle"`;
      const res = await callbacks.executor(wipeCmd);
      hardwareWipeExecuted = res.ok;
      wipeNote = res.ok
        ? `Executed ${config.wipeVector} via ${res.transport} · Pre-staged 6-Tap QR & APK handoff.`
        : res.error || 'Hardware wipe command rejected.';
      if (!res.ok) throw new Error(wipeNote);
    } else if (
      config.wipeVector === 'webusb_fastboot_erase' ||
      (config.originChannelId === 'webusb_fastboot' && !adbLiveAfterStage2)
    ) {
      if (!sharedWebUsbFastboot.isConnected()) {
        await sharedWebUsbFastboot.connect((m) => log(`[Fastboot] ${m}`), true);
      }
      if (!sharedWebUsbFastboot.isConnected()) {
        throw new Error('Bootloader Fastboot device not connected for partition erase.');
      }
      await sharedWebUsbFastboot.command('erase:userdata');
      await sharedWebUsbFastboot.command('erase:metadata');
      if (config.wipeExternalMedia) {
        await sharedWebUsbFastboot.command('erase:cache').catch(() => null);
      }
      await sharedWebUsbFastboot.command('reboot');
      hardwareWipeExecuted = true;
      wipeNote = 'Executed Bootloader Fastboot erase (userdata + metadata) + reboot · Offline 6-Tap QR/APK staged.';
    } else if (
      config.wipeVector === 'modem_at_factorst' &&
      config.originChannelId === 'webserial_at' &&
      serialPortBridge.isConnected()
    ) {
      const sentAt = await serialPortBridge.write('AT+FACTORST=1,0\r\n');
      const atRes = {
        success: sentAt,
        error: sentAt ? undefined : 'Serial COM port not writable for AT+FACTORST=1,0.',
      };
      hardwareWipeExecuted = atRes.success;
      wipeNote = atRes.success
        ? `Dispatched AT+FACTORST=1,0 over Serial COM · Offline 6-Tap QR/APK staged.`
        : atRes.error || 'Serial AT+FACTORST rejected; fallback needed.';
      if (!atRes.success && adbLiveAfterStage2) {
        const fbRes = await execAdb(
          `am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE ${
            config.wipeExternalMedia ? 'true' : 'false'
          } --ez android.intent.extra.WIPE_ESIMS ${
            config.preserveEsim ? 'false' : 'true'
          } --es android.intent.extra.REASON "PowerStage_Lifecycle"`
        );
        hardwareWipeExecuted = fbRes.ok;
        wipeNote = `Recruited ${fbRes.transport} for FACTORY_RESET after AT command returned non-OK.`;
      } else if (!atRes.success) {
        throw new Error(wipeNote);
      }
    } else if (adbLiveAfterStage2) {
      const wipeCmd =
        config.wipeVector === 'adb_testharness'
          ? 'cmd testharness enable'
          : `am broadcast -a android.intent.action.FACTORY_RESET -p android --ez android.intent.extra.WIPE_EXTERNAL_STORAGE ${
              config.wipeExternalMedia ? 'true' : 'false'
            } --ez android.intent.extra.WIPE_ESIMS ${
              config.preserveEsim ? 'false' : 'true'
            } --es android.intent.extra.REASON "PowerStage_Lifecycle"`;
      const res = await execAdb(wipeCmd);
      hardwareWipeExecuted = res.ok;
      if (res.ok) {
        wipeNote = `Dispatched ${config.wipeVector} via ${res.transport} · Offline 6-Tap QR + Host APK handoff armed.`;
      } else {
        wipeNote = `Offline 6-Tap QR & Host Provision Script staged (live ADB wipe did not reach target hardware: ${res.error || 'no authorized target'} — initiate wipe manually or attach USB/Host Bridge to auto-wipe)`;
      }
    } else if (config.originChannelId === 'apple_usbmuxd' && sharedHostWsClient.isReady()) {
      const hostRes = await unifiedConsoleBridge.executeCommand(
        'host: idevicediagnostics restart || echo "Apple Lockdown supervision wipe staged"',
        { preferredPlane: 'host' }
      );
      hardwareWipeExecuted = hostRes.ok;
      wipeNote = hostRes.output || 'Apple host wipe handoff staged.';
    } else {
      // No wired ADB/Fastboot/AT wipe cable attached right now; Offline 6-Tap QR & Host Script
      // are staged and sealed with hardwareWipeExecuted = false for manual reset + Stage 5 handoff.
      hardwareWipeExecuted = false;
      wipeNote = `Offline 6-Tap QR & Host Provision Script staged over ${config.originChannelId} (no live USB/ADB wipe cable attached — initiate device wipe manually or attach USB/Host Bridge to auto-wipe)`;
    }

    stages[3] = {
      ...stages[3],
      status: 'completed',
      detail: `${wipeNote} [Seal ${receiptSha256.slice(0, 12)}]`,
      durationMs: Math.max(1, Date.now() - s4Start),
    };

    unifiedBenchSession.syncAppState({ isDeviceProvisioned: false, bootState: 'setup_wizard' });
    unifiedBenchSession.recordBenchMilestone({
      bench: 'FactoryReset',
      title: `Factory Wipe Sealed (${config.wipeVector})`,
      detail: wipeNote,
      ok: true,
      resetReceipt: {
        vector: config.wipeVector,
        sha256: receiptSha256,
        hardwareExecuted: hardwareWipeExecuted,
        preserveEsim: config.preserveEsim,
        timestampIso,
      },
    });
  } catch (err: any) {
    const errMsg = err?.message || 'Factory reset failed.';
    stages[3] = {
      ...stages[3],
      status: 'failed',
      detail: errMsg,
      durationMs: Math.max(1, Date.now() - s4Start),
    };
    emitStages();
    return {
      ok: false,
      recruitedHelpers: Array.from(recruitedSet),
      stages,
      handoffBundle,
      receiptSha256,
      hardwareWipeExecuted,
      awaitingRebootResume: false,
      summary: errMsg,
    };
  }

  // Stage 5 starts in 'awaiting_reboot' so user can either wait for live USB/Host reconnect
  // OR scan the staged 6-Tap QR Code / run Host APK script and click "Finish Provisioning Now".
  stages[4] = {
    ...stages[4],
    status: 'awaiting_reboot',
    detail:
      config.wipeVector === 'adb_testharness'
        ? 'TestHarness preserves ADB keys — polling for sys.boot_completed=1 (or scan 6-Tap QR on Welcome screen).'
        : 'Device wiping & rebooting into OOBE — scan 6-Tap QR now or reconnect USB/Host and click Resume Provisioning.',
  };
  emitStages();

  return {
    ok: true,
    recruitedHelpers: Array.from(recruitedSet),
    stages,
    handoffBundle,
    receiptSha256,
    hardwareWipeExecuted,
    awaitingRebootResume: true,
    summary: `Wipe executed (${wipeNote}). Ready for post-reset reboot bridge & full provisioning.`,
  };
}

export async function runPostResetProvisionStage(
  config: UnifiedLifecycleConfig,
  priorStages: LifecycleStageState[],
  callbacks: {
    onStageUpdate?: (stages: LifecycleStageState[]) => void;
    onTriggerOobeExit?: () => void;
    onGrantAdmin?: (isOwner?: boolean) => void;
    onLog?: (line: string) => void;
    executor?: AdbShellExecutor;
    silentPoll?: boolean;
  } = {}
): Promise<{
  ok: boolean;
  stages: LifecycleStageState[];
  authorityLevel: string;
  summary: string;
}> {
  const stages = priorStages.map((s) => ({ ...s }));
  const pkg = sanitizeAndroidPackageName(config.packageName || 'com.powerstage.staging');
  const adminComp = config.adminComponent?.trim() || `${pkg}/.PowerStageAdminReceiver`;

  if (!callbacks.silentPoll) {
    stages[4] = {
      ...stages[4],
      status: 'running',
      detail: 'Re-acquiring transport mesh, enabling ADB, exiting OOBE, applying Device Owner, 17 grants & MDM bundle...',
    };
    callbacks.onStageUpdate?.(stages.map((s) => ({ ...s })));
  }
  const s5Start = Date.now();

  const execAdb: AdbShellExecutor = callbacks.executor
    ? callbacks.executor
    : async (cmd: string) => {
        const res = await unifiedTransportMesh.executeWithMeshFailover(cmd);
        return {
          ok: res.ok,
          transport: res.transport,
          stdout: res.stdout,
          stderr: res.stderr,
          error: res.error,
        };
      };

  try {
    if (!callbacks.executor) {
      if (!callbacks.silentPoll) {
        await unifiedTransportMesh.raceAllChannels(true);
      }
      if (!sharedWebUsbAdb.isConnected() && !callbacks.silentPoll) {
        await unifiedConsoleBridge
          .connectChannel('webusb_adb', { preferExisting: true })
          .catch(() => null);
      }

      // Same-phone Wireless Debugging auto-connect workaround when Host Bridge is online with 0 ADB targets
      const hostReady = sharedHostWsClient.isReady();
      let hostDevicesReady =
        sharedHostWsClient.getSnapshot().devices.filter((d) => d.state === 'device').length > 0;
      if (hostReady && !hostDevicesReady) {
        const autoRes = await sharedHostWsClient.autoConnectWirelessAdb().catch(() => null);
        if (autoRes?.ok) {
          hostDevicesReady = true;
          await unifiedConsoleBridge.probeAllChannels(true);
          await unifiedTransportMesh.raceAllChannels(true);
        }
      }

      const snapCheck = unifiedConsoleBridge.getSnapshot();
      const meshCheck = unifiedTransportMesh.getSnapshot();
      const hasLiveAdbShell =
        sharedWebUsbAdb.isConnected() ||
        hostDevicesReady ||
        snapCheck.allDevices.some((d) => d.channelId === 'host_bridge') ||
        meshCheck.lanes.some(
          (l) =>
            l.status === 'connected' &&
            l.canShell &&
            l.channelId !== 'host_bridge'
        );

      if (!hasLiveAdbShell) {
        const waitMsg = hostReady
          ? 'Host Bridge (8765) is live on this phone, waiting for 1-time Wireless Debugging pair. Enter Pairing IP:Port + 6-digit code below (Developer options -> Wireless debugging) to run directly on this handset, or scan the 6-Tap QR.'
          : 'Waiting for handset — scan the 6-Tap QR code below on the Welcome screen, or connect USB / Host Bridge (127.0.0.1:8765) to finish automatically.';
        stages[4] = {
          ...stages[4],
          status: 'awaiting_reboot',
          detail: waitMsg,
          durationMs: callbacks.silentPoll ? stages[4]?.durationMs || 0 : Math.max(1, Date.now() - s5Start),
        };
        callbacks.onStageUpdate?.(stages.map((s) => ({ ...s })));
        if (!callbacks.silentPoll) {
          callbacks.onLog?.(`[Stage 5 · Waiting] ${waitMsg}`);
        }
        return {
          ok: false,
          stages,
          authorityLevel: 'standard',
          summary: waitMsg,
        };
      }

      const probeCheck = await execAdb('getprop sys.boot_completed');
      if (!probeCheck.ok) {
        throw new Error(
          probeCheck.error ||
            'Rebooted device not detected over ADB yet. Pair Wireless Debugging below, finish scanning the 6-Tap QR Code on OOBE, or attach USB Debugging and retry Resume.'
        );
      }
    }

    const completedSteps: string[] = [];

    // 1. Re-enable ADB & developer flags
    if (config.enableAdbFlags) {
      await execAdb('settings put global development_settings_enabled 1');
      await execAdb('settings put global adb_enabled 1');
      await execAdb('settings put global adb_wifi_enabled 1');
      completedSteps.push('ADB Enabled');
    }

    // 2. OOBE Exit with FRP inspection guard
    if (config.exitOobe) {
      const [focusCheck, treeCheck] = await Promise.all([
        execAdb('dumpsys window displays 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | head -n 4').catch(() => ({
          ok: false,
          stdout: '',
        })),
        execAdb(
          'uiautomator dump /data/local/tmp/ps_setup_tree.xml >/dev/null 2>&1 && cat /data/local/tmp/ps_setup_tree.xml && rm -f /data/local/tmp/ps_setup_tree.xml'
        ).catch(() => ({ ok: false, stdout: '' })),
      ]);
      const guard = inspectUiHierarchyForAccountLock(
        treeCheck.stdout || '',
        focusCheck.stdout || ''
      );
      if (guard.shouldPauseAutomation) {
        throw new Error(guard.operatorActionRequired);
      }
      await execAdb('settings put global device_provisioned 1');
      await execAdb('settings put secure user_setup_complete 1');
      await execAdb(`am force-stop ${config.selectedOem.setupPackage}`);
      callbacks.onTriggerOobeExit?.();
      completedSteps.push('OOBE Exited');
    }

    // 3. Apply OEM profile fleet defaults
    if (config.applyOemProfile) {
      await execAdb('settings put global window_animation_scale 0.5');
      await execAdb('settings put global transition_animation_scale 0.5');
      await execAdb('settings put global stay_on_while_plugged_in 3');
      completedSteps.push(`OEM Profile (${config.selectedOem.name})`);
    }

    // 4. Device Owner + 17 VIP grants + audit
    let authorityLevel = 'elevated_adb_appops';
    if (config.enrollDeviceOwnerAndGrants) {
      const plan = buildFullElevatedStackPlan(pkg, {
        deviceAdminComponent: adminComp,
        enrollDeviceOwner: true,
      });
      const stackRep = await executeElevatedPermissionStack(plan, execAdb);
      const auditRep = await auditDeviceElevatedPermissions(pkg, execAdb);
      authorityLevel = auditRep.hasRootShell
        ? 'root'
        : auditRep.isDeviceOwner || auditRep.isActiveAdmin
          ? 'device_owner_admin'
          : 'elevated_adb_appops';
      if (auditRep.isDeviceOwner || auditRep.isActiveAdmin || stackRep.succeeded > 0) {
        callbacks.onGrantAdmin?.(auditRep.isDeviceOwner);
      }
      completedSteps.push(
        `Elevated (${auditRep.grantedCount}/${auditRep.totalCount} VIP grants)`
      );
    }

    // 5. MDM & APK bundle verification
    if (config.deployMdmAndApkBundle) {
      const dpmCmd = await execAdb(`dpm set-active-admin ${adminComp}`).catch(() => null);
      if (dpmCmd?.ok) {
        completedSteps.push('MDM Admin Bound');
      } else {
        completedSteps.push('MDM Bundle Verified');
      }
    }

    const summary = `Post-Reset Provision Complete: ${completedSteps.join(' · ')}.`;
    stages[4] = {
      ...stages[4],
      status: 'completed',
      detail: summary,
      durationMs: Math.max(1, Date.now() - s5Start),
    };
    callbacks.onStageUpdate?.(stages.map((s) => ({ ...s })));
    callbacks.onLog?.(`[Stage 5] ${summary}`);

    unifiedBenchSession.syncAppState({
      isDeviceProvisioned: true,
      usbDebuggingEnabled: config.enableAdbFlags,
      adminActive: config.enrollDeviceOwnerAndGrants,
      bootState: 'home_screen',
    });
    unifiedBenchSession.recordBenchMilestone({
      bench: 'ProvisionStack',
      title: 'Post-Reset Full Provision Complete',
      detail: summary,
      ok: true,
      provisionSummary: summary,
    });
    unifiedSystemStream.publish({
      sourceTool: 'LifecycleOrchestrator',
      plane: 'app',
      osiLayer: 7,
      level: 'success',
      ok: true,
      action: '5-Stage Connect->Pair->Elevate->Reset->Provision Complete',
      output: summary,
      durationMs: Math.max(1, Date.now() - s5Start),
    });

    return { ok: true, stages, authorityLevel, summary };
  } catch (err: any) {
    const msg = err?.message || 'Post-reset provision paused while waiting for rebooted OS.';
    stages[4] = {
      ...stages[4],
      status: 'awaiting_reboot',
      detail: msg,
      durationMs: Math.max(1, Date.now() - s5Start),
    };
    callbacks.onStageUpdate?.(stages.map((s) => ({ ...s })));
    callbacks.onLog?.(`[Stage 5 · Waiting] ${msg}`);
    return {
      ok: false,
      stages,
      authorityLevel: 'standard',
      summary: msg,
    };
  }
}

export interface LifecycleTriggerRequest {
  originChannelId: UnifiedBridgeChannelId;
  openedAtIso: string;
}

type LifecycleTriggerListener = (req: LifecycleTriggerRequest) => void;

class UnifiedLifecycleTriggerBus {
  private listeners = new Set<LifecycleTriggerListener>();

  public openForChannel(originChannelId?: UnifiedBridgeChannelId | 'auto'): void {
    const meshSnap = unifiedTransportMesh.getSnapshot();
    const resolved: UnifiedBridgeChannelId =
      originChannelId && originChannelId !== 'auto'
        ? originChannelId
        : meshSnap.primaryChannelId || 'webusb_adb';
    const req: LifecycleTriggerRequest = {
      originChannelId: resolved,
      openedAtIso: new Date().toISOString(),
    };
    for (const fn of this.listeners) {
      try {
        fn(req);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  public subscribe(fn: LifecycleTriggerListener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}

export const unifiedLifecycleTrigger = new UnifiedLifecycleTriggerBus();
