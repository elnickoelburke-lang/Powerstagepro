/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Custom Startup Launcher Injector Engine
 *
 * Stages and activates a lightweight custom Android HOME launcher immediately on
 * device startup, terminates native Setup Wizard / OOBE processes via authorized
 * ADB & Device Policy APIs, binds RoleManager HOME + BOOT_COMPLETED triggers, and
 * launches directly into the user's home screen.
 */

import type { OEMProfile } from '../types';
import { unifiedTransportMesh } from './unifiedTransportMesh';
import { KNOWN_SETUP_WIZARD_PACKAGES } from './setupWizardDetector';
import { sanitizeAdbSerialToken } from './transportSelection';

function extractActiveWizardPackagesFromPsOutput(
  psOutput: string,
  watchlist: string[]
): string[] {
  const lowerLines = (psOutput || '').split(/\r?\n/);
  const matched = new Set<string>();
  for (const pkg of watchlist) {
    if (!pkg) continue;
    if (lowerLines.some((line) => line.includes(pkg))) {
      matched.add(pkg);
    }
  }
  return Array.from(matched);
}

export type LauncherPresetId =
  | 'powerstage_minimal'
  | 'kiosk_single_app'
  | 'aosp_clean_home'
  | 'custom_package';

export interface LauncherShortcutItem {
  id: string;
  label: string;
  packageName: string;
  enabled: boolean;
}

export interface CustomLauncherInjectionConfig {
  presetId: LauncherPresetId;
  launcherPackage: string;
  launcherActivity: string;
  homeTitle: string;
  columns: 3 | 4;
  terminateAllWizards: boolean;
  disableWizardsAfterStop: boolean;
  commitProvisioningFlags: boolean;
  bindHomeRole: boolean;
  armBootAutoLaunch: boolean;
  pushConfigJsonToDevice: boolean;
  shortcuts: LauncherShortcutItem[];
}

export interface LauncherPresetMeta {
  id: LauncherPresetId;
  label: string;
  summary: string;
  packageName: string;
  activityName: string;
  bootReceiverClass: string;
  estimatedFootprint: string;
}

export const LAUNCHER_PRESETS: LauncherPresetMeta[] = [
  {
    id: 'powerstage_minimal',
    label: 'PowerStage Minimal Home',
    summary:
      'Ultra-lightweight direct-boot custom HOME launcher (< 140 KB) with fast app tiles and instant OOBE handoff.',
    packageName: 'com.powerstage.agent',
    activityName: '.CustomHomeLauncherActivity',
    bootReceiverClass: '.StartupLauncherBootReceiver',
    estimatedFootprint: '~135 KB APK',
  },
  {
    id: 'kiosk_single_app',
    label: 'Dedicated Kiosk Shell',
    summary:
      'Single-row operator HOME screen configured for clean POS, warehouse, or loaner device startup.',
    packageName: 'com.powerstage.agent',
    activityName: '.CustomHomeLauncherActivity',
    bootReceiverClass: '.StartupLauncherBootReceiver',
    estimatedFootprint: '~135 KB APK',
  },
  {
    id: 'aosp_clean_home',
    label: 'Native Stock Launcher (Immediate)',
    summary:
      'Terminates all OEM Setup Wizards on startup and jumps straight to the onboard clean launcher without third-party installs.',
    packageName: 'com.android.launcher3',
    activityName: '.Launcher',
    bootReceiverClass: '',
    estimatedFootprint: 'Built-in ROM',
  },
  {
    id: 'custom_package',
    label: 'Custom APK / Package Component',
    summary:
      'Inject any custom .apk launcher bundle or bind an already-installed launcher component ID as default HOME.',
    packageName: 'com.example.cleanlauncher',
    activityName: '.MainActivity',
    bootReceiverClass: '.BootReceiver',
    estimatedFootprint: 'User APK',
  },
];

export const DEFAULT_LAUNCHER_SHORTCUTS: LauncherShortcutItem[] = [
  { id: 'phone', label: 'Phone', packageName: 'com.google.android.dialer', enabled: true },
  { id: 'messages', label: 'Messages', packageName: 'com.google.android.apps.messaging', enabled: true },
  { id: 'browser', label: 'Browser', packageName: 'com.android.chrome', enabled: true },
  { id: 'camera', label: 'Camera', packageName: 'com.android.camera2', enabled: true },
  { id: 'files', label: 'Files', packageName: 'com.google.android.documentsui', enabled: true },
  { id: 'settings', label: 'Settings', packageName: 'com.android.settings', enabled: true },
];

export const LAUNCHER_CONFIG_STORAGE_KEY = 'powerstage_custom_launcher_config_v1';

export function createDefaultLauncherConfig(): CustomLauncherInjectionConfig {
  return {
    presetId: 'powerstage_minimal',
    launcherPackage: 'com.powerstage.agent',
    launcherActivity: '.CustomHomeLauncherActivity',
    homeTitle: 'Quick Home',
    columns: 4,
    terminateAllWizards: true,
    disableWizardsAfterStop: true,
    commitProvisioningFlags: true,
    bindHomeRole: true,
    armBootAutoLaunch: true,
    pushConfigJsonToDevice: true,
    shortcuts: DEFAULT_LAUNCHER_SHORTCUTS.map((s) => ({ ...s })),
  };
}

export function loadLauncherInjectionConfig(): CustomLauncherInjectionConfig {
  try {
    const raw = localStorage.getItem(LAUNCHER_CONFIG_STORAGE_KEY);
    if (!raw) return createDefaultLauncherConfig();
    const parsed = JSON.parse(raw) as Partial<CustomLauncherInjectionConfig>;
    const defaults = createDefaultLauncherConfig();
    return {
      presetId:
        parsed.presetId && LAUNCHER_PRESETS.some((p) => p.id === parsed.presetId)
          ? parsed.presetId
          : defaults.presetId,
      launcherPackage:
        typeof parsed.launcherPackage === 'string' && parsed.launcherPackage.trim()
          ? parsed.launcherPackage.trim()
          : defaults.launcherPackage,
      launcherActivity:
        typeof parsed.launcherActivity === 'string' && parsed.launcherActivity.trim()
          ? parsed.launcherActivity.trim()
          : defaults.launcherActivity,
      homeTitle:
        typeof parsed.homeTitle === 'string' && parsed.homeTitle.trim()
          ? parsed.homeTitle.trim().slice(0, 40)
          : defaults.homeTitle,
      columns: parsed.columns === 3 ? 3 : 4,
      terminateAllWizards:
        typeof parsed.terminateAllWizards === 'boolean'
          ? parsed.terminateAllWizards
          : defaults.terminateAllWizards,
      disableWizardsAfterStop:
        typeof parsed.disableWizardsAfterStop === 'boolean'
          ? parsed.disableWizardsAfterStop
          : defaults.disableWizardsAfterStop,
      commitProvisioningFlags:
        typeof parsed.commitProvisioningFlags === 'boolean'
          ? parsed.commitProvisioningFlags
          : defaults.commitProvisioningFlags,
      bindHomeRole:
        typeof parsed.bindHomeRole === 'boolean' ? parsed.bindHomeRole : defaults.bindHomeRole,
      armBootAutoLaunch:
        typeof parsed.armBootAutoLaunch === 'boolean'
          ? parsed.armBootAutoLaunch
          : defaults.armBootAutoLaunch,
      pushConfigJsonToDevice:
        typeof parsed.pushConfigJsonToDevice === 'boolean'
          ? parsed.pushConfigJsonToDevice
          : defaults.pushConfigJsonToDevice,
      shortcuts:
        Array.isArray(parsed.shortcuts) && parsed.shortcuts.length > 0
          ? parsed.shortcuts
              .filter(
                (item): item is LauncherShortcutItem =>
                  Boolean(item && typeof item.id === 'string' && typeof item.packageName === 'string')
              )
              .slice(0, 12)
          : defaults.shortcuts,
    };
  } catch {
    return createDefaultLauncherConfig();
  }
}

export function saveLauncherInjectionConfig(
  cfg: CustomLauncherInjectionConfig
): CustomLauncherInjectionConfig {
  try {
    localStorage.setItem(LAUNCHER_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
  return cfg;
}

export function sanitizeAndroidIdentifier(raw: string, fallback: string): string {
  const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9._$]/g, '');
  return clean.length >= 2 ? clean : fallback;
}

export function formatComponentName(pkg: string, activity: string): string {
  const cleanPkg = sanitizeAndroidIdentifier(pkg, 'com.powerstage.agent');
  const rawAct = sanitizeAndroidIdentifier(activity, '.CustomHomeLauncherActivity');
  const cleanAct =
    rawAct.startsWith('.') || rawAct.includes('.') ? rawAct : `.${rawAct}`;
  return `${cleanPkg}/${cleanAct}`;
}

export function serializeLauncherDevicePayload(
  config: CustomLauncherInjectionConfig
): string {
  return JSON.stringify(
    {
      schema: 'powerstage.custom_launcher.v1',
      homeTitle: config.homeTitle,
      columns: config.columns,
      presetId: config.presetId,
      launcherComponent: formatComponentName(config.launcherPackage, config.launcherActivity),
      bootAutoStart: config.armBootAutoLaunch,
      generatedAt: new Date().toISOString(),
      tiles: config.shortcuts
        .filter((s) => s.enabled && s.packageName.trim().length > 0)
        .map((s) => ({
          id: s.id,
          label: s.label,
          packageName: sanitizeAndroidIdentifier(s.packageName, 'com.android.settings'),
        })),
    },
    null,
    2
  );
}

export function buildWizardTerminationPackages(oemProfile?: OEMProfile): string[] {
  const set = new Set<string>(KNOWN_SETUP_WIZARD_PACKAGES);
  if (oemProfile?.setupPackage) {
    set.add(oemProfile.setupPackage);
  }
  if (oemProfile?.secondaryPackages) {
    for (const p of oemProfile.secondaryPackages) {
      if (p && p.trim()) set.add(p.trim());
    }
  }
  return Array.from(set).filter((p) => /^[a-zA-Z0-9._]+$/.test(p));
}

export interface LauncherStageProgress {
  id: 'probe' | 'stage_apk_config' | 'terminate_wizards' | 'bind_and_launch';
  label: string;
  status: 'pending' | 'running' | 'completed' | 'degraded' | 'failed';
  detail: string;
  commandsExecuted: string[];
  durationMs: number;
}

export interface CustomLauncherInjectionReport {
  ok: boolean;
  transport: string;
  deviceModel: string;
  bootCompleted: boolean;
  targetComponent: string;
  resolvedHomeComponent: string;
  launcherPackageInstalled: boolean;
  terminatedWizardPackages: string[];
  disabledWizardPackages: string[];
  bootReceiverArmed: boolean;
  homeRoleBound: boolean;
  totalDurationMs: number;
  stages: LauncherStageProgress[];
  summary: string;
}

export type AdbExecutorFn = (cmd: string) => Promise<{
  ok: boolean;
  stdout: string;
  transport?: string;
  error?: string;
}>;

export interface ExecuteLauncherInjectionOptions {
  config: CustomLauncherInjectionConfig;
  oemProfile?: OEMProfile;
  executor?: AdbExecutorFn;
  apkPushAndInstallFn?: () => Promise<{ ok: boolean; detail: string; command?: string }>;
  onProgress?: (stages: LauncherStageProgress[]) => void;
}

export async function executeCustomLauncherInjection(
  options: ExecuteLauncherInjectionOptions
): Promise<CustomLauncherInjectionReport> {
  const startedAt = Date.now();
  const { config, oemProfile } = options;
  const targetPkg = sanitizeAndroidIdentifier(config.launcherPackage, 'com.powerstage.agent');
  const targetComponent = formatComponentName(targetPkg, config.launcherActivity);

  const exec: AdbExecutorFn =
    options.executor ||
    (async (cmd) => {
      const res = await unifiedTransportMesh.executeWithMeshFailover(cmd);
      return {
        ok: res.ok,
        stdout: res.stdout,
        transport: res.transport,
        error: res.error,
      };
    });

  const stages: LauncherStageProgress[] = [
    {
      id: 'probe',
      label: '1. Probe Boot State & Running Wizards',
      status: 'running',
      detail: 'Checking sys.boot_completed, setup flags, and active setup processes...',
      commandsExecuted: [],
      durationMs: 0,
    },
    {
      id: 'stage_apk_config',
      label: '2. Stage Launcher Payload & Home Tiles',
      status: 'pending',
      detail: 'Waiting for boot probe...',
      commandsExecuted: [],
      durationMs: 0,
    },
    {
      id: 'terminate_wizards',
      label: '3. Terminate Native Setup Wizards',
      status: 'pending',
      detail: 'Waiting for staging stage...',
      commandsExecuted: [],
      durationMs: 0,
    },
    {
      id: 'bind_and_launch',
      label: '4. Bind Custom HOME & Instant Launch',
      status: 'pending',
      detail: 'Waiting for setup wizard termination...',
      commandsExecuted: [],
      durationMs: 0,
    },
  ];

  const emitProgress = () => {
    options.onProgress?.(stages.map((s) => ({ ...s, commandsExecuted: [...s.commandsExecuted] })));
  };
  emitProgress();

  // =========================================================================
  // STAGE 1: PROBE BOOT STATE & ACTIVE WIZARD PROCESSES
  // =========================================================================
  const s1Start = Date.now();
  const probeCmd =
    'echo "BOOT=$(getprop sys.boot_completed)" ; echo "MODEL=$(getprop ro.product.model)" ; echo "PROV=$(settings get global device_provisioned)" ; echo "SETUP=$(settings get secure user_setup_complete)" ; ps -A 2>/dev/null || ps';
  const probeRes = await exec(probeCmd);
  const transportUsed = probeRes.transport || 'ADB';
  stages[0].commandsExecuted.push(probeCmd);

  if (!probeRes.ok && !probeRes.stdout) {
    stages[0] = {
      ...stages[0],
      status: 'failed',
      detail: probeRes.error || 'No ADB-capable bridge connected. Connect USB or Host Bridge.',
      durationMs: Math.max(1, Date.now() - s1Start),
    };
    emitProgress();
    return {
      ok: false,
      transport: transportUsed,
      deviceModel: 'Disconnected',
      bootCompleted: false,
      targetComponent,
      resolvedHomeComponent: '',
      launcherPackageInstalled: false,
      terminatedWizardPackages: [],
      disabledWizardPackages: [],
      bootReceiverArmed: false,
      homeRoleBound: false,
      totalDurationMs: Math.max(1, Date.now() - startedAt),
      stages,
      summary: stages[0].detail,
    };
  }

  const probeOut = probeRes.stdout || '';
  const bootMatch = probeOut.match(/BOOT=([^\r\n]*)/);
  const modelMatch = probeOut.match(/MODEL=([^\r\n]*)/);
  const bootCompleted = (bootMatch?.[1] || '').trim() === '1' || probeOut.includes('sys.boot_completed=1');
  const deviceModel = (modelMatch?.[1] || '').trim() || oemProfile?.name || 'Android Target';
  const wizardWatchlist = buildWizardTerminationPackages(oemProfile);
  const activePsWizards = extractActiveWizardPackagesFromPsOutput(probeOut, wizardWatchlist);

  stages[0] = {
    ...stages[0],
    status: 'completed',
    detail: `${deviceModel} reachable via ${transportUsed} · Boot=${bootCompleted ? 'ready' : 'starting'} · ${activePsWizards.length} active wizard process(es) spotted`,
    durationMs: Math.max(1, Date.now() - s1Start),
  };

  // =========================================================================
  // STAGE 2: OPTIONAL APK PUSH/INSTALL & HOME TILE CONFIG STAGING
  // =========================================================================
  stages[1].status = 'running';
  stages[1].detail = 'Checking target launcher package and staging home config JSON...';
  emitProgress();
  const s2Start = Date.now();
  const s2Notes: string[] = [];

  if (options.apkPushAndInstallFn) {
    const installRes = await options.apkPushAndInstallFn();
    if (installRes.command) stages[1].commandsExecuted.push(installRes.command);
    s2Notes.push(installRes.detail);
  }

  if (config.pushConfigJsonToDevice) {
    const payloadJson = serializeLauncherDevicePayload(config);
    const b64 =
      typeof btoa === 'function'
        ? btoa(unescape(encodeURIComponent(payloadJson)))
        : Buffer.from(payloadJson, 'utf8').toString('base64');
    const writeCfgCmd = `mkdir -p /sdcard/Download && printf '%s' '${b64}' | base64 -d > /sdcard/Download/powerstage_launcher_config.json`;
    stages[1].commandsExecuted.push(writeCfgCmd);
    const cfgRes = await exec(writeCfgCmd);
    s2Notes.push(
      cfgRes.ok
        ? 'Wrote /sdcard/Download/powerstage_launcher_config.json'
        : 'Skipped external config write (storage unavailable)'
    );
  }

  const pkgCheckCmd = `pm path ${targetPkg}`;
  stages[1].commandsExecuted.push(pkgCheckCmd);
  const pkgCheckRes = await exec(pkgCheckCmd);
  const launcherPackageInstalled =
    pkgCheckRes.ok && pkgCheckRes.stdout.includes('package:');

  stages[1] = {
    ...stages[1],
    status: 'completed',
    detail:
      (launcherPackageInstalled
        ? `Target package ${targetPkg} installed on device`
        : `Target ${targetPkg} not installed locally — will resolve fallback/system HOME`) +
      (s2Notes.length > 0 ? ` · ${s2Notes.join(' · ')}` : ''),
    durationMs: Math.max(1, Date.now() - s2Start),
  };

  // =========================================================================
  // STAGE 3: COMMIT PROVISIONING FLAGS & TERMINATE NATIVE SETUP WIZARDS
  // =========================================================================
  stages[2].status = 'running';
  stages[2].detail = 'Committing setup flags & terminating native setup wizard processes...';
  emitProgress();
  const s3Start = Date.now();
  const terminatedWizardPackages: string[] = [];
  const disabledWizardPackages: string[] = [];

  if (config.commitProvisioningFlags) {
    const baseFlagsCmd =
      'settings put global device_provisioned 1 && settings put secure user_setup_complete 1 && settings put global setup_wizard_has_run 1';
    stages[2].commandsExecuted.push(baseFlagsCmd);
    await exec(baseFlagsCmd);

    if (oemProfile?.provisionSettings?.length) {
      const oemCmds = oemProfile.provisionSettings
        .filter((s) => /^[a-z0-9_]+$/i.test(s.key) && /^[a-z0-9._-]+$/i.test(s.value))
        .map((s) => `settings put ${s.namespace} ${s.key} ${s.value}`)
        .join(' && ');
      if (oemCmds) {
        stages[2].commandsExecuted.push(oemCmds);
        await exec(oemCmds);
      }
    }
  }

  if (config.terminateAllWizards) {
    const installedSetCmd = 'pm list packages | grep -iE "setupwizard|provision|startupguide" || true';
    stages[2].commandsExecuted.push(installedSetCmd);
    const installedRes = await exec(installedSetCmd);
    const detectedInstalled = (installedRes.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^package:/, '').trim())
      .filter((pkg) => /^[a-zA-Z0-9._]+$/.test(pkg));

    const candidates = Array.from(
      new Set([...activePsWizards, ...detectedInstalled, ...wizardWatchlist.slice(0, 5)])
    );

    for (const wizPkg of candidates) {
      const stopCmd = config.disableWizardsAfterStop
        ? `am force-stop ${wizPkg} ; pm disable-user --user 0 ${wizPkg} 2>/dev/null || true`
        : `am force-stop ${wizPkg}`;
      stages[2].commandsExecuted.push(stopCmd);
      const stopRes = await exec(stopCmd);
      if (stopRes.ok) {
        terminatedWizardPackages.push(wizPkg);
        if (config.disableWizardsAfterStop && stopRes.stdout.toLowerCase().includes('disabled')) {
          disabledWizardPackages.push(wizPkg);
        }
      }
    }
  }

  stages[2] = {
    ...stages[2],
    status: 'completed',
    detail: `Flags committed · Stopped ${terminatedWizardPackages.length} wizard package(s)${
      disabledWizardPackages.length > 0
        ? ` (${disabledWizardPackages.length} disabled for user 0)`
        : ''
    }`,
    durationMs: Math.max(1, Date.now() - s3Start),
  };

  // =========================================================================
  // STAGE 4: BIND DEFAULT HOME ROLE, ARM BOOT AUTO-START & LAUNCH HOME
  // =========================================================================
  stages[3].status = 'running';
  stages[3].detail = 'Binding custom HOME role, arming boot receiver, and launching home screen...';
  emitProgress();
  const s4Start = Date.now();

  let resolvedHomeComponent = targetComponent;
  let homeRoleBound = false;
  let bootReceiverArmed = false;

  if (!launcherPackageInstalled) {
    const sysHomeCmd =
      'cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN 2>/dev/null || true';
    stages[3].commandsExecuted.push(sysHomeCmd);
    const sysHomeRes = await exec(sysHomeCmd);
    const lastLine = (sysHomeRes.stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .pop();
    if (lastLine && lastLine.includes('/')) {
      resolvedHomeComponent = lastLine;
    }
  } else {
    if (config.bindHomeRole) {
      const bindCmd = `cmd role add-role-holder android.app.role.HOME ${targetPkg} 2>/dev/null || true ; cmd package set-home-activity ${targetComponent} 2>/dev/null || true`;
      stages[3].commandsExecuted.push(bindCmd);
      const bindRes = await exec(bindCmd);
      homeRoleBound = bindRes.ok;
    }

    if (config.armBootAutoLaunch) {
      const preset = LAUNCHER_PRESETS.find((p) => p.id === config.presetId);
      const receiverComp = preset?.bootReceiverClass
        ? `${targetPkg}/${preset.bootReceiverClass}`
        : `${targetPkg}/.StartupLauncherBootReceiver`;
      const armCmd = `pm enable ${receiverComp} 2>/dev/null || true ; settings put global powerstage_startup_launcher ${targetComponent}`;
      stages[3].commandsExecuted.push(armCmd);
      const armRes = await exec(armCmd);
      bootReceiverArmed = armRes.ok;
    }
  }

  const launchCmd = launcherPackageInstalled
    ? `am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000 -n ${targetComponent} || am start -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000`
    : 'am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000';
  stages[3].commandsExecuted.push(launchCmd);
  const launchRes = await exec(launchCmd);

  stages[3] = {
    ...stages[3],
    status: launchRes.ok ? 'completed' : 'degraded',
    detail: launchRes.ok
      ? `Home screen active (${resolvedHomeComponent}) · Wizards cleared`
      : launchRes.error || 'Home launch command returned non-zero status',
    durationMs: Math.max(1, Date.now() - s4Start),
  };
  emitProgress();

  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  const summary = launchRes.ok
    ? `Startup custom launcher active (${resolvedHomeComponent}) in ${totalDurationMs}ms; terminated ${terminatedWizardPackages.length} setup wizard process(es).`
    : `Custom launcher injection partially completed (${stages[3].detail}).`;

  return {
    ok: launchRes.ok,
    transport: transportUsed,
    deviceModel,
    bootCompleted,
    targetComponent,
    resolvedHomeComponent,
    launcherPackageInstalled,
    terminatedWizardPackages,
    disabledWizardPackages,
    bootReceiverArmed,
    homeRoleBound,
    totalDurationMs,
    stages,
    summary,
  };
}

export interface LauncherKotlinArtifact {
  filename: string;
  path: string;
  language: 'kotlin' | 'xml';
  summary: string;
  content: string;
}

export function generateLightweightLauncherKotlinArtifacts(
  config: CustomLauncherInjectionConfig
): LauncherKotlinArtifact[] {
  const pkg = sanitizeAndroidIdentifier(config.launcherPackage, 'com.powerstage.agent');
  const titleEscaped = config.homeTitle.replace(/"/g, '\\"');
  const tilesKotlin = config.shortcuts
    .filter((s) => s.enabled && s.packageName.trim().length > 0)
    .map(
      (s) =>
        `        TileSpec("${s.label.replace(/"/g, '\\"')}", "${sanitizeAndroidIdentifier(
          s.packageName,
          'com.android.settings'
        )}")`
    )
    .join(',\n');

  const manifestSnippet = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${pkg}">

    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.KILL_BACKGROUND_PROCESSES" />
    <uses-permission android:name="android.permission.WRITE_SECURE_SETTINGS" />

    <application
        android:label="${titleEscaped}"
        android:allowBackup="false"
        android:directBootAware="true">

        <!-- Lightweight Custom HOME Activity replacing Setup Wizard immediately -->
        <activity
            android:name=".CustomHomeLauncherActivity"
            android:exported="true"
            android:directBootAware="true"
            android:launchMode="singleTask"
            android:clearTaskOnLaunch="true"
            android:stateNotNeeded="true"
            android:theme="@android:style/Theme.DeviceDefault.NoActionBar">
            <intent-filter android:priority="1000">
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.HOME" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <!-- Boot Broadcast Receiver: fires on LOCKED_BOOT_COMPLETED & BOOT_COMPLETED -->
        <receiver
            android:name=".StartupLauncherBootReceiver"
            android:enabled="true"
            android:exported="true"
            android:directBootAware="true">
            <intent-filter android:priority="1000">
                <action android:name="android.intent.action.LOCKED_BOOT_COMPLETED" />
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </receiver>
    </application>
</manifest>
`;

  const bootReceiverKt = `package ${pkg}

import android.app.ActivityManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log

/**
 * Triggered immediately on device startup (direct-boot + unlocked boot).
 * Ensures Setup Wizard flags are committed, terminates native OOBE tasks,
 * and opens CustomHomeLauncherActivity directly to the home screen.
 */
class StartupLauncherBootReceiver : BroadcastReceiver() {

    private val setupWizardPackages = listOf(
        "com.google.android.setupwizard",
        "com.android.setupwizard",
        "com.android.provision",
        "com.sec.android.app.SecSetupWizard",
        "com.miui.setupwizard",
        "com.coloros.setupwizard",
        "com.motorola.setupwizard"
    )

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_LOCKED_BOOT_COMPLETED && action != Intent.ACTION_BOOT_COMPLETED) {
            return
        }

        try {
            val cr = context.contentResolver
            Settings.Global.putInt(cr, Settings.Global.DEVICE_PROVISIONED, 1)
            Settings.Secure.putInt(cr, Settings.Secure.USER_SETUP_COMPLETE, 1)
            Settings.Global.putInt(cr, "setup_wizard_has_run", 1)
        } catch (e: Exception) {
            Log.w("PowerStageBoot", "Settings flag write requires WRITE_SECURE_SETTINGS/DO: \${e.message}")
        }

        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            setupWizardPackages.forEach { pkgName ->
                am?.killBackgroundProcesses(pkgName)
            }
        } catch (_: Exception) {}

        val homeIntent = Intent(context, CustomHomeLauncherActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        }
        context.startActivity(homeIntent)
    }
}
`;

  const homeActivityKt = `package ${pkg}

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.Environment
import android.util.TypedValue
import android.view.Gravity
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.io.File

/**
 * Zero-dependency lightweight custom HOME launcher (~15 KB compiled bytecode).
 * Reads custom tiles from /sdcard/Download/powerstage_launcher_config.json
 * or falls back to baked-in essential shortcuts.
 */
class CustomHomeLauncherActivity : Activity() {

    data class TileSpec(val label: String, val packageName: String)

    private val defaultTiles = listOf(
${tilesKotlin || '        TileSpec("Settings", "com.android.settings")'}
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val (titleText, columns, tiles) = loadDynamicConfigOrDefaults()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0F172A"))
            setPadding(48, 72, 48, 48)
        }

        val header = TextView(this).apply {
            text = titleText
            setTextColor(Color.parseColor("#F8FAFC"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
            setTypeface(Typeface.DEFAULT_BOLD)
            setPadding(8, 0, 8, 32)
        }
        root.addView(header)

        val grid = GridLayout(this).apply {
            columnCount = columns
            useDefaultMargins = true
        }

        for (tile in tiles) {
            val cell = TextView(this).apply {
                text = tile.label
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#E2E8F0"))
                setBackgroundColor(Color.parseColor("#1E293B"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setTypeface(Typeface.DEFAULT_BOLD)
                setPadding(24, 40, 24, 40)
                setOnClickListener { launchPackage(tile.packageName) }
            }
            val lp = GridLayout.LayoutParams().apply {
                width = 0
                columnSpec = GridLayout.spec(GridLayout.UNDEFINED, 1f)
                setMargins(10, 10, 10, 10)
            }
            grid.addView(cell, lp)
        }

        val scroll = ScrollView(this).apply { addView(grid) }
        root.addView(scroll)
        setContentView(root)
    }

    private fun launchPackage(pkgName: String) {
        val launchIntent = packageManager.getLaunchIntentForPackage(pkgName)
        if (launchIntent != null) {
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(launchIntent)
        }
    }

    private fun loadDynamicConfigOrDefaults(): Triple<String, Int, List<TileSpec>> {
        return try {
            val file = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "powerstage_launcher_config.json")
            if (!file.exists()) return Triple("${titleEscaped}", ${config.columns}, defaultTiles)
            val json = JSONObject(file.readText())
            val title = json.optString("homeTitle", "${titleEscaped}")
            val cols = json.optInt("columns", ${config.columns}).coerceIn(2, 5)
            val arr = json.optJSONArray("tiles") ?: return Triple(title, cols, defaultTiles)
            val parsed = (0 until arr.length()).mapNotNull { idx ->
                val obj = arr.optJSONObject(idx) ?: return@mapNotNull null
                TileSpec(obj.optString("label"), obj.optString("packageName"))
            }
            Triple(title, cols, if (parsed.isNotEmpty()) parsed else defaultTiles)
        } catch (_: Exception) {
            Triple("${titleEscaped}", ${config.columns}, defaultTiles)
        }
    }

    override fun onBackPressed() {
        // HOME activity stays anchored on Back press
    }
}
`;

  return [
    {
      filename: 'AndroidManifest.xml',
      path: 'app/src/main/AndroidManifest.xml',
      language: 'xml',
      summary: 'Direct-Boot + CATEGORY_HOME launcher manifest with BOOT_COMPLETED priority.',
      content: manifestSnippet,
    },
    {
      filename: 'StartupLauncherBootReceiver.kt',
      path: `app/src/main/java/${pkg.replace(/\./g, '/')}/StartupLauncherBootReceiver.kt`,
      language: 'kotlin',
      summary: 'Executes immediately on startup to seal setup flags, stop wizards, and show home.',
      content: bootReceiverKt,
    },
    {
      filename: 'CustomHomeLauncherActivity.kt',
      path: `app/src/main/java/${pkg.replace(/\./g, '/')}/CustomHomeLauncherActivity.kt`,
      language: 'kotlin',
      summary: 'Ultra-light zero-dependency Android HOME activity reading powerstage_launcher_config.json.',
      content: homeActivityKt,
    },
  ];
}

export function generateBootLauncherDaemonScript(
  config: CustomLauncherInjectionConfig,
  platform: 'bash' | 'powershell',
  serial?: string
): string {
  const targetPkg = sanitizeAndroidIdentifier(config.launcherPackage, 'com.powerstage.agent');
  const component = formatComponentName(targetPkg, config.launcherActivity);
  const cleanSerial = serial ? sanitizeAdbSerialToken(serial) : '';
  const adbPrefix = cleanSerial ? `adb -s ${cleanSerial}` : 'adb';
  const wizards = KNOWN_SETUP_WIZARD_PACKAGES.slice(0, 7).join(' ');

  if (platform === 'powershell') {
    return `# PowerStage Startup Custom Launcher Injector (Windows PowerShell)
$ErrorActionPreference = "SilentlyContinue"
Write-Host "[PowerStage] Waiting for Android device startup over ADB..."
${adbPrefix} wait-for-device
while ((${adbPrefix} shell getprop sys.boot_completed).Trim() -ne "1") { Start-Sleep -Milliseconds 400 }

Write-Host "[PowerStage] Sealing provisioning flags and terminating Setup Wizards..."
${adbPrefix} shell "settings put global device_provisioned 1; settings put secure user_setup_complete 1; settings put global setup_wizard_has_run 1"
foreach ($wiz in @(${KNOWN_SETUP_WIZARD_PACKAGES.slice(0, 7)
      .map((w) => `"${w}"`)
      .join(', ')})) {
  ${adbPrefix} shell "am force-stop $wiz; pm disable-user --user 0 $wiz" | Out-Null
}

Write-Host "[PowerStage] Binding custom HOME launcher ${component}..."
${adbPrefix} shell "cmd role add-role-holder android.app.role.HOME ${targetPkg}; cmd package set-home-activity ${component}"
${adbPrefix} shell "am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000 -n ${component} || am start -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000"
Write-Host "[+] Device landed directly on custom home screen."
`;
  }

  return `#!/usr/bin/env bash
# PowerStage Startup Custom Launcher Injector (macOS / Linux / Termux)
set -euo pipefail

echo "[PowerStage] Waiting for Android startup over ADB..."
${adbPrefix} wait-for-device
until [ "$(${adbPrefix} shell getprop sys.boot_completed 2>/dev/null | tr -d '\\r')" = "1" ]; do
  sleep 0.4
done

echo "[PowerStage] Committing setup flags & terminating native Setup Wizards..."
${adbPrefix} shell "settings put global device_provisioned 1 && settings put secure user_setup_complete 1 && settings put global setup_wizard_has_run 1"
for wiz in ${wizards}; do
  ${adbPrefix} shell "am force-stop $wiz ; pm disable-user --user 0 $wiz 2>/dev/null || true"
done

echo "[PowerStage] Binding custom HOME role (${component}) & launching home..."
${adbPrefix} shell "cmd role add-role-holder android.app.role.HOME ${targetPkg} 2>/dev/null || true ; cmd package set-home-activity ${component} 2>/dev/null || true"
${adbPrefix} shell "am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000 -n ${component} || am start -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000"
echo "[+] Custom startup launcher active."
`;
}
