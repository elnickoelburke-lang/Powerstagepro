/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OEMProfile } from '../types';
import type { WebUsbAdbTransport } from './webUsbAdbTransport';
import type { ManifestDeviceRow } from './manifestSpreadsheet';
import {
  buildAdbCommandsFromBlueprint,
  loadActiveUemBlueprint,
  type UnifiedUemBlueprint,
} from './uemSuperSuiteEngine';

export const MANIFEST_STORAGE_KEY = 'powerstage_warehouse_manifest_v1';
export const STAGING_RUN_RECORDED_EVENT = 'powerstage:staging-run-recorded';

export interface StoredManifestSnapshot {
  manifestName: string;
  importedAtIso: string;
  rows: ManifestDeviceRow[];
}

export interface AutoStagePipelineResult {
  ok: boolean;
  serial: string;
  model: string;
  imei: string;
  durationMs: number;
  manifestMatched: ManifestDeviceRow | null;
  manifestName: string | null;
  blueprintApplied: string;
  appliedCommandsCount: number;
  receiptRunId?: string;
  receiptHash?: string;
  error?: string;
}

function normalizeId(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function loadActiveManifestSnapshot(): StoredManifestSnapshot | null {
  try {
    const raw = localStorage.getItem(MANIFEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredManifestSnapshot>;
    if (!parsed || typeof parsed.manifestName !== 'string' || !Array.isArray(parsed.rows)) {
      return null;
    }
    return {
      manifestName: parsed.manifestName,
      importedAtIso: parsed.importedAtIso || new Date().toISOString(),
      rows: parsed.rows,
    };
  } catch {
    return null;
  }
}

export function lookupManifestDevice(serialOrImei: string): {
  manifestName: string;
  device: ManifestDeviceRow;
} | null {
  const needle = normalizeId(serialOrImei);
  if (!needle) return null;
  const snap = loadActiveManifestSnapshot();
  if (!snap) return null;

  const hit = snap.rows.find(
    (r) =>
      normalizeId(r.serialNumber) === needle ||
      (r.imei ? normalizeId(r.imei) === needle : false)
  );

  if (!hit) return null;
  return {
    manifestName: snap.manifestName,
    device: hit,
  };
}

export interface RecordRunReceiptInput {
  deviceSerial: string;
  deviceModel: string;
  profileId: string;
  method: string;
  transport: string;
  status: 'completed' | 'failed' | 'partial';
  durationMs: number;
  verificationOutput: string;
  operator?: string;
}

export async function recordStagingRunReceipt(
  input: RecordRunReceiptInput
): Promise<{ runId?: string; payloadHash?: string }> {
  try {
    const res = await fetch('/api/v1/staging/runs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PowerStage-Client': 'web-ui',
      },
      body: JSON.stringify({
        deviceSerial: input.deviceSerial,
        deviceModel: input.deviceModel,
        profileId: input.profileId,
        method: input.method,
        transport: input.transport,
        status: input.status,
        durationMs: Math.max(0, Math.round(input.durationMs)),
        verificationOutput: input.verificationOutput,
        operator: input.operator || 'bench-operator',
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      run?: { runId?: string; payloadHash?: string };
    };

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(STAGING_RUN_RECORDED_EVENT, {
          detail: {
            serial: input.deviceSerial,
            status: input.status,
            runId: data?.run?.runId,
          },
        })
      );
    }

    return {
      runId: data?.run?.runId,
      payloadHash: data?.run?.payloadHash,
    };
  } catch {
    return {};
  }
}

export async function executeDay0AutoStageOnTransport(
  transport: WebUsbAdbTransport,
  opts: {
    selectedProfile: OEMProfile;
    scannedOverrideSerial?: string;
    blueprintOverride?: UnifiedUemBlueprint;
    autoGrantPermissions?: boolean;
    onProgress?: (stepMessage: string) => void;
  }
): Promise<AutoStagePipelineResult> {
  const t0 = performance.now();
  const bp = opts.blueprintOverride || loadActiveUemBlueprint();
  let probedSerial = opts.scannedOverrideSerial?.trim() || 'USB-ADB-TARGET';
  let probedModel = opts.selectedProfile.name;
  let probedImei = '';

  try {
    opts.onProgress?.('Probing attached handset serial, model & IMEI over WebUSB ADB...');
    const probeOut = await transport.shell(
      'echo "SER=$(getprop ro.serialno)"; echo "MOD=$(getprop ro.product.model)"; echo "IMEI=$(getprop gsm.imei1)"'
    );
    const serMatch = probeOut.match(/SER=([^\r\n]+)/);
    const modMatch = probeOut.match(/MOD=([^\r\n]+)/);
    const imeiMatch = probeOut.match(/IMEI=([^\r\n]+)/);

    if (serMatch && serMatch[1].trim() && serMatch[1].trim() !== 'unknown') {
      probedSerial = serMatch[1].trim();
    }
    if (modMatch && modMatch[1].trim()) {
      probedModel = modMatch[1].trim();
    }
    if (imeiMatch && imeiMatch[1].trim()) {
      probedImei = imeiMatch[1].trim();
    }
  } catch {
    // Proceed cleanly if prop probe partially failed
  }

  // Reconcile against active warehouse manifest (by serial, IMEI, or scanned override)
  const manifestHit =
    lookupManifestDevice(probedSerial) ||
    (probedImei ? lookupManifestDevice(probedImei) : null) ||
    (opts.scannedOverrideSerial ? lookupManifestDevice(opts.scannedOverrideSerial) : null);

  const canonicalSerial =
    manifestHit?.device.serialNumber || opts.scannedOverrideSerial?.trim() || probedSerial;

  try {
    opts.onProgress?.(`Executing Day-0 OOBE completion (${opts.selectedProfile.setupPackage})...`);
    await transport.runProvisioningCompletionSequence([opts.selectedProfile.setupPackage]);

    const uemCommands = buildAdbCommandsFromBlueprint(bp);
    opts.onProgress?.(
      `Pushing Multi-UEM blueprint "${bp.blueprintName}" (${uemCommands.length} directives)...`
    );
    for (const cmd of uemCommands) {
      await transport.shell(cmd);
    }

    const durationMs = Math.max(1, Math.round(performance.now() - t0));
    const imeiSuffix = probedImei || manifestHit?.device.imei;
    const verificationOutput = [
      'SETUP=1 PROV=1',
      `UEM_BP=${bp.blueprintName}`,
      imeiSuffix ? `IMEI=${imeiSuffix}` : '',
      manifestHit ? `MANIFEST=${manifestHit.manifestName}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    opts.onProgress?.('Sealing ECDSA staging receipt & updating Warehouse Manifest...');
    const receipt = await recordStagingRunReceipt({
      deviceSerial: canonicalSerial,
      deviceModel: manifestHit?.device.deviceModel || probedModel,
      profileId: opts.selectedProfile.id,
      method: 'day0_auto_stage_uem',
      transport: 'WEBUSB_ADB',
      status: 'completed',
      durationMs,
      verificationOutput,
      operator: 'auto-stage-pipeline',
    });

    return {
      ok: true,
      serial: canonicalSerial,
      model: manifestHit?.device.deviceModel || probedModel,
      imei: imeiSuffix || '',
      durationMs,
      manifestMatched: manifestHit?.device ?? null,
      manifestName: manifestHit?.manifestName ?? null,
      blueprintApplied: bp.blueprintName,
      appliedCommandsCount: uemCommands.length + 1,
      receiptRunId: receipt.runId,
      receiptHash: receipt.payloadHash,
    };
  } catch (err: unknown) {
    const durationMs = Math.max(1, Math.round(performance.now() - t0));
    const msg = err instanceof Error ? err.message : 'Auto-Stage pipeline execution failed';
    const imeiSuffix = probedImei || manifestHit?.device.imei;

    await recordStagingRunReceipt({
      deviceSerial: canonicalSerial,
      deviceModel: manifestHit?.device.deviceModel || probedModel,
      profileId: opts.selectedProfile.id,
      method: 'day0_auto_stage_uem',
      transport: 'WEBUSB_ADB',
      status: 'failed',
      durationMs,
      verificationOutput: `ERR: ${msg}${imeiSuffix ? ` IMEI=${imeiSuffix}` : ''}`,
      operator: 'auto-stage-pipeline',
    });

    return {
      ok: false,
      serial: canonicalSerial,
      model: manifestHit?.device.deviceModel || probedModel,
      imei: imeiSuffix || '',
      durationMs,
      manifestMatched: manifestHit?.device ?? null,
      manifestName: manifestHit?.manifestName ?? null,
      blueprintApplied: bp.blueprintName,
      appliedCommandsCount: 0,
      error: msg,
    };
  }
}
