/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — In-App Programmatic Interface SDK (`window.PowerStageAPI`)
 *
 * Exposes a clean, typed, runtime-validated programmatic contract so automation
 * scripts, browser extensions, or bench tools can interact with PowerStage Pro
 * without clicking through the UI—while strictly enforcing the Global
 * Destructive Safety Gate, Automatic Failure Recovery, and Audit Trail.
 */

import {
  classifyHardwareCommand,
  diagnoseHardwareFailure,
  type HardwareCommandRiskAssessment,
  type HardwareRecoveryPlaybook,
} from './hardwareSafetyGuard';
import {
  unifiedConsoleBridge,
  type ConsolePlaneSelection,
  type UnifiedConsoleBridgeSnapshot,
} from './unifiedConsoleBridge';
import type { DualPlaneCommandResult } from './dualPlaneCommandBus';
import {
  verifyCertificateUniversal,
  type UniversalCertVerificationResult,
} from './operationalAuditSync';

export interface PowerStageProgrammaticSdk {
  readonly version: '1.0.0';
  readonly exec: (
    command: string,
    options?: { preferredPlane?: ConsolePlaneSelection; sourceLabel?: string }
  ) => Promise<DualPlaneCommandResult>;
  readonly classifySafety: (command: string, plane?: string) => HardwareCommandRiskAssessment;
  readonly diagnoseFailure: (errorText: string, command?: string) => HardwareRecoveryPlaybook;
  readonly getBridgeStatus: () => UnifiedConsoleBridgeSnapshot;
  readonly getDevices: () => UnifiedConsoleBridgeSnapshot['allDevices'];
  readonly verifyCertificate: (certificateId: string) => Promise<UniversalCertVerificationResult>;
  readonly getSystemAudit: () => Promise<Record<string, unknown>>;
  readonly getContract: () => Promise<Record<string, unknown>>;
}

declare global {
  interface Window {
    PowerStageAPI?: PowerStageProgrammaticSdk;
  }
}

export function createPowerStageProgrammaticSdk(): PowerStageProgrammaticSdk {
  const sdk: PowerStageProgrammaticSdk = {
    version: '1.0.0',

    async exec(command, options) {
      if (typeof command !== 'string' || !command.trim() || command.length > 2048) {
        throw new TypeError('PowerStageAPI.exec requires a non-empty string command (max 2048 chars).');
      }
      // Never accepts safetyConfirmed bypass from external programmatic callers:
      // destructive commands always pass through GlobalHardwareSafetyOverlay!
      return unifiedConsoleBridge.executeCommand(command.trim(), {
        preferredPlane: options?.preferredPlane || 'auto',
        sourceLabel: options?.sourceLabel || 'PowerStageAPI.exec',
      });
    },

    classifySafety(command, plane) {
      if (typeof command !== 'string') {
        throw new TypeError('PowerStageAPI.classifySafety requires a string command.');
      }
      return classifyHardwareCommand(command, plane);
    },

    diagnoseFailure(errorText, command) {
      if (typeof errorText !== 'string') {
        throw new TypeError('PowerStageAPI.diagnoseFailure requires a string errorText.');
      }
      return diagnoseHardwareFailure(errorText, command);
    },

    getBridgeStatus() {
      return unifiedConsoleBridge.getSnapshot();
    },

    getDevices() {
      return unifiedConsoleBridge.getSnapshot().allDevices;
    },

    async verifyCertificate(certificateId) {
      if (typeof certificateId !== 'string' || !certificateId.trim()) {
        throw new TypeError('PowerStageAPI.verifyCertificate requires a non-empty certificateId.');
      }
      return verifyCertificateUniversal(certificateId.trim());
    },

    async getSystemAudit() {
      const res = await fetch('/api/system/audit', { cache: 'no-store' });
      return (await res.json()) as Record<string, unknown>;
    },

    async getContract() {
      const res = await fetch('/api/v1/contract', { cache: 'no-store' });
      return (await res.json()) as Record<string, unknown>;
    },
  };

  return Object.freeze(sdk);
}

export function installPowerStageProgrammaticSdk(): PowerStageProgrammaticSdk {
  const sdk = createPowerStageProgrammaticSdk();
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, 'PowerStageAPI', {
      value: sdk,
      writable: false,
      configurable: true,
      enumerable: true,
    });
  }
  return sdk;
}
