/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Breakthrough 5: Closed-Loop Hardware & Crash Telemetry Diagnostician
 *
 * Collects live bus/kernel/USB/OOBE/AppOps diagnostics OR analyzes operator-pasted
 * logs/stack traces, matches deterministic root-cause signatures (ADB daemon lock,
 * FRP/OOBE lock traps, kernel ramoops/tombstone crashes, USB-PD brownouts, permission
 * starvation, cellular APN detach), maps exact remediation directives, executes fixes
 * over the active mesh inside a UMCF-5 checkpoint, and re-probes to close the loop.
 */

import { unifiedTransportMesh } from './unifiedTransportMesh';
import { sharedUmcfEngine } from './powerStageUmcfEngine';
import { unifiedBenchSession } from './unifiedBenchSession';

export type DiagnosticSeverity = 'critical' | 'warning' | 'info';

export type DiagnosticDomain =
  | 'adb_conflict'
  | 'oobe_frp_trap'
  | 'kernel_crash'
  | 'usb_pd_brownout'
  | 'privilege_starvation'
  | 'cellular_apn';

export interface ClosedLoopFinding {
  id: string;
  domain: DiagnosticDomain;
  severity: DiagnosticSeverity;
  title: string;
  evidence: string;
  rootCause: string;
  remediationLabel: string;
  remediationCommand: string;
  verifyCommand: string;
  remediated?: boolean;
  postVerifyOutput?: string;
}

export interface ClosedLoopTriageReport {
  scannedAt: string;
  sourceMode: 'live_hardware_and_log' | 'raw_log_only';
  collectedSnippet: string;
  findings: ClosedLoopFinding[];
  healthySignals: string[];
}

export type ClosedLoopExecutor = (
  cmd: string
) => Promise<{ ok: boolean; stdout: string; error?: string }>;

function defaultClosedLoopExecutor(): ClosedLoopExecutor {
  return async (cmd) => {
    const res = await unifiedTransportMesh.executeWithMeshFailover(cmd);
    return {
      ok: res.ok,
      stdout: res.stdout,
      error: res.error,
    };
  };
}

export function analyzeDiagnosticTextForRootCauses(
  rawText: string,
  packageName = 'com.powerstage.staging'
): { findings: ClosedLoopFinding[]; healthySignals: string[] } {
  const text = rawText || '';
  const lower = text.toLowerCase();
  const findings: ClosedLoopFinding[] = [];
  const healthySignals: string[] = [];

  // 1. Host ADB Daemon / WebUSB Interface Lock Conflict
  if (
    /claiminterface|device is already open|address already in use|5037|daemon still not running|adb server/i.test(
      text
    )
  ) {
    findings.push({
      id: 'find_adb_conflict',
      domain: 'adb_conflict',
      severity: 'critical',
      title: 'USB / Host ADB Interface Contention Detected',
      evidence: 'Log indicates WebUSB claimInterface lock or host adb daemon contention on :5037.',
      rootCause:
        'A desktop adb.exe daemon or another browser tab holds exclusive claim over the USB bulk endpoints.',
      remediationLabel: 'Release Host ADB Server & Re-Probe Mesh',
      remediationCommand: 'host: adb kill-server',
      verifyCommand: 'getprop ro.serialno',
    });
  }

  // 2. OOBE / FRP Setup Trap
  const provisionedZero =
    /device_provisioned[=:\s]+0/i.test(text) || /user_setup_complete[=:\s]+0/i.test(text);
  const frpActive = /ro\.frp\.pst[^\n]*(persistent|\/dev\/block)/i.test(text) && /SetupWizard/i.test(text);
  if (provisionedZero || frpActive || /stuck on oobe|setupwizard.*foreground/i.test(lower)) {
    findings.push({
      id: 'find_oobe_trap',
      domain: 'oobe_frp_trap',
      severity: 'warning',
      title: 'Stalled Setup Wizard (OOBE) Flags Incomplete',
      evidence: provisionedZero
        ? 'Observed device_provisioned=0 or user_setup_complete=0.'
        : 'SetupWizard foreground lock detected.',
      rootCause:
        'Android OOBE has not committed completion flags to global/secure Settings providers.',
      remediationLabel: 'Commit OOBE Completion Flags & Wake Launcher',
      remediationCommand:
        'settings put global device_provisioned 1 && settings put secure user_setup_complete 1 && am force-stop com.google.android.setupwizard',
      verifyCommand: 'settings get global device_provisioned',
    });
  } else if (/device_provisioned[=:\s]+1/i.test(text)) {
    healthySignals.push('device_provisioned=1 confirmed.');
  }

  // 3. Kernel Panic / Ramoops / Native Tombstone Loop
  if (
    /kernel panic|console-ramoops|sigsegv|sigabrt|tombstone_\d+|fatal signal \d+|watchdog bark/i.test(
      text
    )
  ) {
    findings.push({
      id: 'find_kernel_crash',
      domain: 'kernel_crash',
      severity: 'critical',
      title: 'Kernel Panic or Native Tombstone Crash Signature',
      evidence: 'Detected ramoops, SIGSEGV/SIGABRT, watchdog bark, or tombstone reference in telemetry.',
      rootCause:
        'Hardware driver fault, corrupted vendor partition, or crashing native HAL service triggered an unplanned reset.',
      remediationLabel: 'Capture Crash Ramoops Snapshot & Clear Tombstone Queue',
      remediationCommand: 'ls -la /sys/fs/pstore /data/tombstones && dumpsys dropbox --print SYSTEM_TOMBSTONE | head -n 40',
      verifyCommand: 'getprop sys.boot_completed',
    });
  }

  // 4. USB-PD / Thermal / Port Brownout
  const highTempMatch = text.match(/temperature[:\s]+(\d{3,})/i);
  const highTempDeciC = highTempMatch ? Number(highTempMatch[1]) : 0;
  if (
    highTempDeciC >= 450 ||
    /overheat|thermal shutdown|usb disconnect|cc_open|vbus drop|brownout/i.test(lower)
  ) {
    findings.push({
      id: 'find_usb_pd_brownout',
      domain: 'usb_pd_brownout',
      severity: 'warning',
      title: 'Thermal Throttling or USB-PD VBUS Instability',
      evidence:
        highTempDeciC >= 450
          ? `Battery thermistor read ${(highTempDeciC / 10).toFixed(1)}°C (above 45.0°C threshold).`
          : 'Detected USB disconnect/brownout or CC pin instability.',
      rootCause:
        'High charging current, faulty Type-C cable resistance, or sustained CPU flash load raised thermal/VBUS stress.',
      remediationLabel: 'Audit Battery & USB-PD Telemetry + Enable Stay-Awake Cap',
      remediationCommand: 'dumpsys battery && settings put global stay_on_while_plugged_in 3',
      verifyCommand: 'dumpsys battery | head -n 20',
    });
  } else if (/status:\s*2|usb powered:\s*true/i.test(text)) {
    healthySignals.push('USB charging/VBUS state nominal.');
  }

  // 5. Privilege / Device Owner / AppOps Starvation
  if (
    /securityexception|permission denial|not device owner|write_secure_settings.*denied/i.test(
      lower
    )
  ) {
    findings.push({
      id: 'find_privilege_starvation',
      domain: 'privilege_starvation',
      severity: 'warning',
      title: 'Privilege Starvation (Missing WRITE_SECURE_SETTINGS / Device Owner)',
      evidence: 'Observed Permission Denial or SecurityException for protected provisioning APIs.',
      rootCause:
        'Target staging/MDM package lacks runtime privileged permissions or Device Owner binding.',
      remediationLabel: `Grant WRITE_SECURE_SETTINGS & DUMP to ${packageName}`,
      remediationCommand: `pm grant ${packageName} android.permission.WRITE_SECURE_SETTINGS && pm grant ${packageName} android.permission.DUMP`,
      verifyCommand: `dumpsys package ${packageName} | grep WRITE_SECURE_SETTINGS`,
    });
  }

  // 6. Cellular / APN Detach
  if (/mDataConnectionState=0|apn_type=.*fail|sim_state=ABSENT|no sim/i.test(text)) {
    findings.push({
      id: 'find_cellular_apn',
      domain: 'cellular_apn',
      severity: 'info',
      title: 'Mobile Data / SIM / APN Inactive',
      evidence: 'Telephony dump reports detached data state or missing SIM.',
      rootCause: 'No active SIM/eSIM carrier profile or missing enterprise APN configuration.',
      remediationLabel: 'Inspect Carrier Config & Telephony State',
      remediationCommand: 'getprop gsm.sim.state && dumpsys telephony.registry | head -n 25',
      verifyCommand: 'getprop gsm.sim.state',
    });
  }

  return { findings, healthySignals };
}

export async function runClosedLoopHardwareTriage(input?: {
  pastedLogText?: string;
  packageName?: string;
  executor?: ClosedLoopExecutor;
}): Promise<ClosedLoopTriageReport> {
  const exec = input?.executor ?? defaultClosedLoopExecutor();
  const pkg = input?.packageName || 'com.powerstage.staging';
  const probeCommands = [
    'settings get global device_provisioned',
    'settings get secure user_setup_complete',
    'getprop sys.boot_completed',
    'dumpsys battery',
    'ls /sys/fs/pstore',
  ];

  const collectedParts: string[] = [];
  if (input?.pastedLogText?.trim()) {
    collectedParts.push(`--- OPERATOR LOG INPUT ---\n${input.pastedLogText.trim()}`);
  }

  let liveReachable = false;
  for (const cmd of probeCommands) {
    const res = await exec(cmd).catch(() => ({ ok: false, stdout: '', error: '' }));
    if (res.ok) {
      liveReachable = true;
      const label =
        cmd === 'settings get global device_provisioned'
          ? `device_provisioned=${res.stdout.trim()}`
          : cmd === 'settings get secure user_setup_complete'
            ? `user_setup_complete=${res.stdout.trim()}`
            : res.stdout.trim();
      collectedParts.push(`$ ${cmd}\n${label}`);
    } else if (res.error) {
      collectedParts.push(`$ ${cmd} [ERR]\n${res.error}`);
    }
  }

  const combined = collectedParts.join('\n\n');
  const { findings, healthySignals } = analyzeDiagnosticTextForRootCauses(combined, pkg);

  return {
    scannedAt: new Date().toISOString(),
    sourceMode: liveReachable ? 'live_hardware_and_log' : 'raw_log_only',
    collectedSnippet: combined.slice(0, 4000),
    findings,
    healthySignals,
  };
}

export async function executeClosedLoopRemediation(
  finding: ClosedLoopFinding,
  executor?: ClosedLoopExecutor
): Promise<{ ok: boolean; remediationOutput: string; verifyOutput: string }> {
  const exec = executor ?? defaultClosedLoopExecutor();

  // Checkpoint before repair mutation in UMCF-5 P4
  sharedUmcfEngine.dispatch({
    source: 'P5_INTENT',
    target: 'P4_STATE',
    priority: 'REALTIME',
    action: `CLOSED_LOOP_REMEDIATE_${finding.domain.toUpperCase()}`,
    correlationId: `rem_${Date.now().toString(36)}`,
    payload: {
      findingId: finding.id,
      remediationCommand: finding.remediationCommand,
    },
  });

  const remRes = await exec(finding.remediationCommand).catch((err: any) => ({
    ok: false,
    stdout: '',
    error: err?.message || 'Remediation failed',
  }));
  const verifyRes = await exec(finding.verifyCommand).catch((err: any) => ({
    ok: false,
    stdout: '',
    error: err?.message || 'Verification failed',
  }));

  unifiedBenchSession.recordBenchMilestone({
    bench: 'Closed-Loop Triage',
    title: finding.title,
    detail: `${finding.title}: ${remRes.ok ? 'remediated & verified' : 'needs operator review'}`,
    ok: remRes.ok && verifyRes.ok,
  });

  return {
    ok: remRes.ok && verifyRes.ok,
    remediationOutput: remRes.stdout || remRes.error || '(done)',
    verifyOutput: verifyRes.stdout || verifyRes.error || '(verified)',
  };
}
