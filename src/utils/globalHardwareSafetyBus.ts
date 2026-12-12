/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Global Hardware Safety Gate & Failure Recovery Bus
 *
 * Centralizes destructive-command interception and automatic hardware failure
 * recovery across every execution surface (UnifiedConsoleBridge, Quick Shell,
 * Unified Command Console, Batch Job Workflows, Fastboot Flashers, and ADB
 * Terminal) so no destructive command can bypass confirmation or skip audit
 * logging.
 */

import {
  classifyHardwareCommand,
  diagnoseHardwareFailure,
  type HardwareCommandRiskAssessment,
  type HardwareRecoveryPlaybook,
} from './hardwareSafetyGuard';

export interface DestructiveGateRequest {
  id: string;
  command: string;
  plane: string;
  source: string;
  assessment: HardwareCommandRiskAssessment;
  requestedAtIso: string;
}

export interface HardwareSafetyApprovalResult {
  approved: boolean;
  assessment: HardwareCommandRiskAssessment;
  reason?: string;
}

export interface HardwareFailureEvent {
  id: string;
  timestampIso: string;
  source: string;
  command: string;
  rawError: string;
  playbook: HardwareRecoveryPlaybook;
}

export type DestructiveGateHandler = (
  request: DestructiveGateRequest
) => Promise<boolean>;

export type HardwareFailureListener = (event: HardwareFailureEvent) => void;

export type SafetyAuditRecorder = (entry: {
  action: string;
  outcome: 'success' | 'blocked';
  detail: string;
  targetDevice?: string;
}) => void | Promise<void>;

let activeGateHandler: DestructiveGateHandler | null = null;
let activeAuditRecorder: SafetyAuditRecorder | null = null;
const failureListeners = new Set<HardwareFailureListener>();

export function registerDestructiveGateHandler(
  handler: DestructiveGateHandler
): () => void {
  activeGateHandler = handler;
  return () => {
    if (activeGateHandler === handler) {
      activeGateHandler = null;
    }
  };
}

export function registerSafetyAuditRecorder(
  recorder: SafetyAuditRecorder
): () => void {
  activeAuditRecorder = recorder;
  return () => {
    if (activeAuditRecorder === recorder) {
      activeAuditRecorder = null;
    }
  };
}

export function subscribeHardwareFailure(
  listener: HardwareFailureListener
): () => void {
  failureListeners.add(listener);
  return () => {
    failureListeners.delete(listener);
  };
}

export function hasActiveDestructiveGateHandler(): boolean {
  return activeGateHandler !== null;
}

export async function requestHardwareSafetyApproval(
  rawCommand: string,
  plane = 'auto',
  source = 'HardwareCommand'
): Promise<HardwareSafetyApprovalResult> {
  const command = String(rawCommand || '').trim();
  const assessment = classifyHardwareCommand(command, plane);

  if (!assessment.requiresConfirmation) {
    return { approved: true, assessment };
  }

  if (!activeGateHandler) {
    return {
      approved: false,
      assessment,
      reason:
        'Blocked by global destructive hardware safety gate (explicit technician confirmation required).',
    };
  }

  const req: DestructiveGateRequest = {
    id: `gate_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    command,
    plane,
    source,
    assessment,
    requestedAtIso: new Date().toISOString(),
  };

  let approved = false;
  try {
    approved = Boolean(await activeGateHandler(req));
  } catch {
    approved = false;
  }

  if (activeAuditRecorder) {
    try {
      void activeAuditRecorder({
        action: `${assessment.category.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${approved ? 'confirmed' : 'aborted'}`,
        outcome: approved ? 'success' : 'blocked',
        detail: `[${source}] ${approved ? 'Confirmed' : 'Aborted'} destructive command (${plane}): ${command.slice(0, 260)}`,
      });
    } catch {
      // Best-effort audit telemetry
    }
  }

  return {
    approved,
    assessment,
    reason: approved ? undefined : 'Destructive command aborted by technician.',
  };
}

export function reportHardwareFailure(
  errorText: string,
  command = '',
  source = 'HardwareCommand'
): HardwareRecoveryPlaybook {
  const cleanErr = String(errorText || '').trim();
  const playbook = diagnoseHardwareFailure(cleanErr, command);
  const event: HardwareFailureEvent = {
    id: `fail_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestampIso: new Date().toISOString(),
    source,
    command: String(command || '').trim(),
    rawError: cleanErr.slice(0, 600),
    playbook,
  };
  for (const listener of failureListeners) {
    try {
      listener(event);
    } catch {
      // Never break execution on UI listener error
    }
  }
  return playbook;
}
