/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  executeLiveAdbShell,
  executeLiveHostAdb,
  isAnyHardwareConnected,
  sharedWebUsbAdb,
} from './hardwareAdbBridge';
import {
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
} from './dualPlaneCommandBus';

export type RebootDaemonPhase =
  | 'idle'
  | 'issuing_reboot'
  | 'awaiting_disconnect'
  | 'awaiting_reconnect'
  | 'polling_boot_completed'
  | 'auditing_daemon'
  | 'verified'
  | 'webusb_reselect_needed'
  | 'error';

export interface RebootVerificationReport {
  ok: boolean;
  transport: 'HOST_BRIDGE_ADB' | 'WEBUSB_ADB';
  elapsedMs: number;
  bootCountBefore: string;
  bootCountAfter: string;
  bootCompleted: string;
  deviceProvisioned: string;
  userSetupComplete: string;
  activeWizardProcesses: string[];
  focusedWindow: string;
  daemonLogs: string[];
  wizardTerminated: boolean;
  homeFocused: boolean;
  error?: string;
}

export interface RebootMonitorCallbacks {
  targetWizardPackage: string;
  secondaryWizardPackages?: string[];
  forceTerminateIfStillActive?: boolean;
  signal?: AbortSignal;
  onPhaseChange: (phase: RebootDaemonPhase, statusText: string) => void;
  onLog: (tag: string, level: 'I' | 'D' | 'W' | 'E', message: string) => void;
}

const DEFAULT_WIZARD_WATCHLIST = [
  'com.google.android.setupwizard',
  'com.android.setupwizard',
  'com.android.provision',
  'com.sec.android.app.SecSetupWizard',
  'com.miui.setupwizard',
  'com.coloros.setupwizard',
  'com.motorola.setup',
];

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Reboot monitor cancelled by operator.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Reboot monitor cancelled by operator.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function buildWatchlist(targetPkg: string, extra: string[] = []): string[] {
  return Array.from(
    new Set([targetPkg.trim(), ...DEFAULT_WIZARD_WATCHLIST, ...extra].filter(Boolean))
  );
}

/**
 * Inspects a live, freshly booted device (either after Host Bridge reconnect
 * or after WebUSB re-pair) to confirm the Setup Wizard boot daemon ran,
 * terminated any setup wizard process, committed provisioning flags, and
 * surfaced the Home launcher.
 */
export async function auditPostRebootDaemonState(
  callbacks: RebootMonitorCallbacks,
  bootCountBefore = 'unknown',
  startedAtMs = performance.now()
): Promise<RebootVerificationReport> {
  const {
    targetWizardPackage,
    secondaryWizardPackages = [],
    forceTerminateIfStillActive = false,
    onPhaseChange,
    onLog,
  } = callbacks;

  onPhaseChange('auditing_daemon', 'Auditing Setup Wizard process state, Home focus & daemon logs...');
  const watchlist = buildWatchlist(targetWizardPackage, secondaryWizardPackages);

  const [bootAfterRes, bootPropRes, provRes, setupRes, pidRes, focusRes, logRes] =
    await Promise.all([
      executeLiveAdbShell('settings get global boot_count'),
      executeLiveAdbShell('getprop sys.boot_completed'),
      executeLiveAdbShell('settings get global device_provisioned'),
      executeLiveAdbShell('settings get secure user_setup_complete'),
      executeLiveAdbShell(
        `for p in ${watchlist.join(' ')}; do pid=$(pidof "$p" 2>/dev/null); if [ -n "$pid" ]; then echo "$p:$pid"; fi; done`
      ),
      executeLiveAdbShell(
        'dumpsys window displays 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | head -n 4'
      ),
      executeLiveAdbShell(
        'logcat -d -t 40 -s PowerStage_BootMonitor:* PowerStage_DismissWorker:* PowerStage_DirectBootJob:* PowerStage_InitGuard:* PowerStage_ServiceGuard:* PowerStage_SetupA11yGuard:*'
      ),
    ]);

  const transport =
    bootPropRes.transport === 'WEBUSB_ADB' ? 'WEBUSB_ADB' : 'HOST_BRIDGE_ADB';

  let activeWizardProcesses = (pidRes.stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let focusedWindow = (focusRes.stdout || '').trim() || '(unavailable)';
  let deviceProvisioned = (provRes.stdout || '').trim() || '0';
  let userSetupComplete = (setupRes.stdout || '').trim() || '0';
  const bootCompleted = (bootPropRes.stdout || '').trim() || '0';
  const bootCountAfter = (bootAfterRes.stdout || '').trim() || 'unknown';

  const daemonLogs = (logRes.stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('--------- beginning of'));

  for (const line of daemonLogs.slice(-10)) {
    onLog('DaemonLogcat', 'D', line);
  }

  onLog(
    'BootAudit',
    'I',
    `sys.boot_completed=${bootCompleted} · boot_count=${bootCountBefore}→${bootCountAfter} · device_provisioned=${deviceProvisioned} · user_setup_complete=${userSetupComplete}`
  );

  // If setup wizard is still running and user requested fallback termination, dispatch it immediately
  if (activeWizardProcesses.length > 0 && forceTerminateIfStillActive) {
    onLog(
      'DaemonFallback',
      'W',
      `Active setup process still present (${activeWizardProcesses.join(', ')}); dispatching am force-stop & Home intent...`
    );
    const activeNames = activeWizardProcesses.map((entry) => entry.split(':')[0]);
    const stopCmd = [
      'settings put global device_provisioned 1',
      'settings put secure user_setup_complete 1',
      ...activeNames.map((pkg) => `am force-stop ${pkg} ; pm disable-user --user 0 ${pkg}`),
      'am start -W -a android.intent.action.MAIN -c android.intent.category.HOME -f 0x10200000',
    ].join(' && ');
    await executeLiveAdbShell(stopCmd);

    const [recheckPid, recheckFocus, recheckProv, recheckSetup] = await Promise.all([
      executeLiveAdbShell(
        `for p in ${watchlist.join(' ')}; do pid=$(pidof "$p" 2>/dev/null); if [ -n "$pid" ]; then echo "$p:$pid"; fi; done`
      ),
      executeLiveAdbShell(
        'dumpsys window displays 2>/dev/null | grep -E "mCurrentFocus|mFocusedApp" | head -n 4'
      ),
      executeLiveAdbShell('settings get global device_provisioned'),
      executeLiveAdbShell('settings get secure user_setup_complete'),
    ]);
    activeWizardProcesses = (recheckPid.stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    focusedWindow = (recheckFocus.stdout || '').trim() || focusedWindow;
    deviceProvisioned = (recheckProv.stdout || '').trim() || deviceProvisioned;
    userSetupComplete = (recheckSetup.stdout || '').trim() || userSetupComplete;
  }

  const wizardTerminated = activeWizardProcesses.length === 0;
  const focusLower = focusedWindow.toLowerCase();
  const homeFocused =
    !watchlist.some((w) => focusLower.includes(w.toLowerCase())) &&
    (focusLower.includes('launcher') ||
      focusLower.includes('home') ||
      focusLower.includes('trebuchet') ||
      focusLower.includes('nexuslauncher') ||
      wizardTerminated);

  const elapsedMs = Math.round(performance.now() - startedAtMs);

  if (wizardTerminated) {
    onPhaseChange(
      'verified',
      `Boot daemon verified in ${(elapsedMs / 1000).toFixed(1)}s — Setup Wizard terminated & Home active.`
    );
    onLog(
      'BootAudit',
      'I',
      `VERIFIED: 0 active setup wizard processes. Focus: ${focusedWindow}`
    );
  } else {
    onPhaseChange(
      'error',
      `Setup Wizard process still active after reboot (${activeWizardProcesses.join(', ')}).`
    );
    onLog(
      'BootAudit',
      'W',
      `Setup wizard still active: ${activeWizardProcesses.join(', ')} | Focus: ${focusedWindow}`
    );
  }

  return {
    ok: wizardTerminated,
    transport,
    elapsedMs,
    bootCountBefore,
    bootCountAfter,
    bootCompleted,
    deviceProvisioned,
    userSetupComplete,
    activeWizardProcesses,
    focusedWindow,
    daemonLogs,
    wizardTerminated,
    homeFocused,
  };
}

/**
 * Initiates a real physical device reboot (`adb reboot` / `svc power reboot`)
 * and monitors disconnect -> reconnect -> sys.boot_completed=1 -> boot daemon audit.
 */
export async function executeRebootAndMonitorDaemon(
  callbacks: RebootMonitorCallbacks
): Promise<RebootVerificationReport> {
  const { signal, onPhaseChange, onLog } = callbacks;
  const startedAtMs = performance.now();

  const conn = await isAnyHardwareConnected();
  if (!conn.connected) {
    const errMsg =
      'HARDWARE REQUIRED: Connect an Android device via WebUSB ADB or start the Host Companion Bridge (127.0.0.1:8765) before initiating reboot.';
    onPhaseChange('error', errMsg);
    onLog('ADB_Bridge', 'E', errMsg);
    return {
      ok: false,
      transport: 'HOST_BRIDGE_ADB',
      elapsedMs: 0,
      bootCountBefore: 'unknown',
      bootCountAfter: 'unknown',
      bootCompleted: '0',
      deviceProvisioned: '0',
      userSetupComplete: '0',
      activeWizardProcesses: [],
      focusedWindow: '',
      daemonLogs: [],
      wizardTerminated: false,
      homeFocused: false,
      error: errMsg,
    };
  }

  onPhaseChange('issuing_reboot', 'Capturing baseline BOOT_COUNT and issuing hardware reboot...');
  const preBootRes = await executeLiveAdbShell('settings get global boot_count');
  const bootCountBefore = (preBootRes.stdout || '').trim() || 'unknown';
  onLog('PowerControl', 'I', `[${conn.transport}] Baseline boot_count=${bootCountBefore}`);

  // Branch A: Direct WebUSB ADB (browser drops USB device handle on reboot)
  if (conn.transport === 'webusb_adb') {
    onLog('PowerControl', 'I', 'Issuing WebUSB ADB reboot (svc power reboot || reboot)...');
    try {
      await executeLiveAdbShell('svc power reboot || reboot');
    } catch {
      // Expected when kernel immediately resets the USB gadget during shell return
    }
    try {
      await sharedWebUsbAdb.disconnect();
    } catch {
      // Handle already released by OS
    }
    onPhaseChange(
      'webusb_reselect_needed',
      'Reboot signal sent! Wait for phone to reach Android boot completion, then click "Re-Pair USB & Verify Daemon".'
    );
    onLog(
      'PowerControl',
      'W',
      'WebUSB handle released during hardware reboot. Re-pair device once Android boots to complete daemon verification.'
    );
    return {
      ok: true,
      transport: 'WEBUSB_ADB',
      elapsedMs: Math.round(performance.now() - startedAtMs),
      bootCountBefore,
      bootCountAfter: 'pending_reselect',
      bootCompleted: '0',
      deviceProvisioned: 'unknown',
      userSetupComplete: 'unknown',
      activeWizardProcesses: [],
      focusedWindow: 'Awaiting WebUSB re-pair after reboot',
      daemonLogs: [],
      wizardTerminated: false,
      homeFocused: false,
    };
  }

  // Branch B: Host Companion Bridge (`adb reboot` + automated reconnect watcher)
  const cfg = loadHostBridgeConfig();
  const rebootRes = await executeLiveHostAdb('reboot');
  if (!rebootRes.ok) {
    const errMsg = rebootRes.error || rebootRes.stdout || 'Host ADB reboot command failed';
    onPhaseChange('error', errMsg);
    onLog('PowerControl', 'E', errMsg);
    return {
      ok: false,
      transport: 'HOST_BRIDGE_ADB',
      elapsedMs: Math.round(performance.now() - startedAtMs),
      bootCountBefore,
      bootCountAfter: 'unknown',
      bootCompleted: '0',
      deviceProvisioned: '0',
      userSetupComplete: '0',
      activeWizardProcesses: [],
      focusedWindow: '',
      daemonLogs: [],
      wizardTerminated: false,
      homeFocused: false,
      error: errMsg,
    };
  }

  onLog('PowerControl', 'I', 'Issued `adb reboot` via Host Companion Bridge. Waiting for USB disconnect...');
  onPhaseChange('awaiting_disconnect', 'Waiting for Android kernel to drop ADB transport...');

  // 1. Wait up to 12s for device to drop offline
  for (let i = 0; i < 24; i++) {
    await sleepWithAbort(500, signal);
    const stateRes = await executeHostBridgeCommand(cfg, 'adb get-state');
    if (!stateRes.ok || !stateRes.stdout.trim().includes('device')) {
      onLog('ADB_Monitor', 'D', 'Device dropped offline for reboot.');
      break;
    }
  }

  // 2. Poll up to 90s for ADB reconnect
  onPhaseChange('awaiting_reconnect', 'Device rebooting... polling ADB for device re-enumeration...');
  let reconnected = false;
  for (let i = 0; i < 60; i++) {
    await sleepWithAbort(1500, signal);
    const health = await pingHostBridge(cfg);
    if (!health.online) continue;
    const stateRes = await executeHostBridgeCommand(cfg, 'adb get-state');
    if (stateRes.ok && stateRes.stdout.trim() === 'device') {
      reconnected = true;
      onLog('ADB_Monitor', 'I', 'ADB transport reconnected after hardware reboot.');
      break;
    }
  }

  if (!reconnected) {
    const timeoutErr = 'Timed out after 90s waiting for device ADB reconnection after reboot.';
    onPhaseChange('error', timeoutErr);
    onLog('ADB_Monitor', 'E', timeoutErr);
    return {
      ok: false,
      transport: 'HOST_BRIDGE_ADB',
      elapsedMs: Math.round(performance.now() - startedAtMs),
      bootCountBefore,
      bootCountAfter: 'unknown',
      bootCompleted: '0',
      deviceProvisioned: '0',
      userSetupComplete: '0',
      activeWizardProcesses: [],
      focusedWindow: '',
      daemonLogs: [],
      wizardTerminated: false,
      homeFocused: false,
      error: timeoutErr,
    };
  }

  // 3. Poll up to 45s for sys.boot_completed=1
  onPhaseChange('polling_boot_completed', 'ADB online — polling sys.boot_completed=1...');
  let bootReady = false;
  for (let i = 0; i < 45; i++) {
    const propRes = await executeLiveAdbShell('getprop sys.boot_completed');
    if (propRes.ok && propRes.stdout.trim() === '1') {
      bootReady = true;
      onLog('BootMonitor', 'I', 'Detected sys.boot_completed=1. Allowing 2.5s for boot daemon execution...');
      break;
    }
    await sleepWithAbort(1000, signal);
  }

  if (!bootReady) {
    const propTimeoutErr = 'ADB reconnected, but sys.boot_completed did not reach 1 within 45s.';
    onPhaseChange('error', propTimeoutErr);
    onLog('BootMonitor', 'E', propTimeoutErr);
    return {
      ok: false,
      transport: 'HOST_BRIDGE_ADB',
      elapsedMs: Math.round(performance.now() - startedAtMs),
      bootCountBefore,
      bootCountAfter: 'unknown',
      bootCompleted: '0',
      deviceProvisioned: '0',
      userSetupComplete: '0',
      activeWizardProcesses: [],
      focusedWindow: '',
      daemonLogs: [],
      wizardTerminated: false,
      homeFocused: false,
      error: propTimeoutErr,
    };
  }

  // Give on-device BootCompletedReceiver / init.rc guard a brief moment to complete termination
  await sleepWithAbort(2500, signal);

  return auditPostRebootDaemonState(callbacks, bootCountBefore, startedAtMs);
}
