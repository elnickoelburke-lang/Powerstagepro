/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Breakthrough 4: Cryptographic Bus-to-Compliance Attestation Ledger
 *
 * Generates tamper-evident, ECDSA P-256 signed hardware provenance dossiers directly
 * from live bus probes, NIST 800-88 wipe receipts, 30-point QC grades, and MDM
 * Device Owner enrollment state, plus a standalone mathematical verifier.
 */

import { computeSha256Hex } from './ufdStreamVerifier';
import { unifiedBenchSession } from './unifiedBenchSession';
import { unifiedConsoleBridge } from './unifiedConsoleBridge';
import { sharedUmcfEngine } from './powerStageUmcfEngine';

export interface AttestationPayload {
  schemaVersion: 'powerstage.attestation.v1';
  dossierId: string;
  issuedAt: string;
  operatorLabel: string;
  deviceIdentity: {
    serialNumber: string;
    deviceLabel: string;
    manufacturer: string;
    platform: 'android' | 'ios';
    usbVidPid: string | null;
  };
  sanitizationProof: {
    wipeVector: string | null;
    resetReceiptSha256: string | null;
    completedAt: string | null;
    adisaNistAligned: boolean;
  };
  provisioningProof: {
    isDeviceProvisioned: boolean;
    deviceOwnerActive: boolean;
    adminActive: boolean;
    usbDebuggingEnabled: boolean;
    lastProvisionSummary: string | null;
  };
  qcAndLockProof: {
    qcGrade: string | null;
    lockStatus: string | null;
    primaryChannelId: string;
    liaisonChannels: string[];
    umcfCheckpointDepth: number;
  };
  hardwareBusDigestSha256: string;
}

export interface SignedComplianceDossier {
  payload: AttestationPayload;
  canonicalPayloadJson: string;
  payloadSha256: string;
  algorithm: 'ECDSA-P256-SHA256';
  publicKeyJwk: JsonWebKey;
  publicKeyFingerprint: string;
  signatureBase64: string;
}

export interface AttestationVerificationResult {
  valid: boolean;
  hashMatches: boolean;
  signatureValid: boolean;
  computedSha256: string;
  publicKeyFingerprint: string;
  reason: string;
}

const KEYPAIR_STORAGE_KEY = 'powerstage_attestation_ecdsa_jwk_v1';
const LEDGER_STORAGE_KEY = 'powerstage_attestation_ledger_v1';

let ephemeralKeyPair: {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
  fingerprint: string;
} | null = null;

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`)
    .join(',')}}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function getOrCreateOperatorKeyPair(): Promise<{
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
  fingerprint: string;
}> {
  if (ephemeralKeyPair) return ephemeralKeyPair;

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto SubtleCrypto is unavailable in this environment.');
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(KEYPAIR_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          publicJwk: JsonWebKey;
          privateJwk: JsonWebKey;
        };
        if (parsed?.publicJwk && parsed?.privateJwk) {
          const publicKey = await subtle.importKey(
            'jwk',
            parsed.publicJwk,
            { name: 'ECDSA', namedCurve: 'P-256' },
            true,
            ['verify']
          );
          const privateKey = await subtle.importKey(
            'jwk',
            parsed.privateJwk,
            { name: 'ECDSA', namedCurve: 'P-256' },
            true,
            ['sign']
          );
          const fp = await computeSha256Hex(
            new TextEncoder().encode(canonicalizeJson(parsed.publicJwk))
          );
          ephemeralKeyPair = {
            publicKey,
            privateKey,
            publicJwk: parsed.publicJwk,
            fingerprint: fp.slice(0, 16),
          };
          return ephemeralKeyPair;
        }
      }
    }
  } catch {
    // regenerate clean keypair if corrupt
  }

  const kp = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicJwk = await subtle.exportKey('jwk', kp.publicKey);
  const privateJwk = await subtle.exportKey('jwk', kp.privateKey);
  const fingerprint = (
    await computeSha256Hex(new TextEncoder().encode(canonicalizeJson(publicJwk)))
  ).slice(0, 16);

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        KEYPAIR_STORAGE_KEY,
        JSON.stringify({ publicJwk, privateJwk })
      );
    }
  } catch {
    // ignore storage limits
  }

  ephemeralKeyPair = {
    publicKey: kp.publicKey,
    privateKey: kp.privateKey,
    publicJwk,
    fingerprint,
  };
  return ephemeralKeyPair;
}

export async function issueSignedComplianceDossier(input?: {
  operatorLabel?: string;
  usbVidPid?: string | null;
  rawBusEvidence?: string;
}): Promise<SignedComplianceDossier> {
  const bench = unifiedBenchSession.getSnapshot();
  const bridge = unifiedConsoleBridge.getSnapshot();
  const kp = await getOrCreateOperatorKeyPair();

  const rawBusBytes = new TextEncoder().encode(
    input?.rawBusEvidence ||
      JSON.stringify({
        serial: bench.selectedSerial,
        channel: bridge.activeChannel,
        targets: bridge.adbTargets.map((t) => t.serial),
        reset: bench.lastResetReceipt,
      })
  );
  const hardwareBusDigestSha256 = await computeSha256Hex(rawBusBytes);

  const payload: AttestationPayload = {
    schemaVersion: 'powerstage.attestation.v1',
    dossierId: `ATT-${Date.now().toString(36).toUpperCase()}`,
    issuedAt: new Date().toISOString(),
    operatorLabel: input?.operatorLabel?.trim() || 'Authorized Depot Engineer',
    deviceIdentity: {
      serialNumber: bench.selectedSerial || bridge.adbTargets[0]?.serial || 'UNBOUND',
      deviceLabel: bench.deviceLabel,
      manufacturer: bench.selectedOem.manufacturer,
      platform: bench.targetPlatform,
      usbVidPid: input?.usbVidPid ?? null,
    },
    sanitizationProof: {
      wipeVector: bench.lastResetReceipt?.vector ?? null,
      resetReceiptSha256: bench.lastResetReceipt?.sha256 ?? null,
      completedAt: bench.lastResetReceipt?.timestampIso ?? null,
      adisaNistAligned: Boolean(bench.lastResetReceipt?.sha256),
    },
    provisioningProof: {
      isDeviceProvisioned: bench.isDeviceProvisioned,
      deviceOwnerActive: bench.isDeviceOwner,
      adminActive: bench.adminActive,
      usbDebuggingEnabled: bench.usbDebuggingEnabled,
      lastProvisionSummary: bench.lastProvisionSummary,
    },
    qcAndLockProof: {
      qcGrade: bench.lastQcGrade,
      lockStatus: bench.lastLockStatus,
      primaryChannelId: bench.primaryChannelId ?? 'standby',
      liaisonChannels: [...bench.recruitedLiaisonChannels],
      umcfCheckpointDepth: sharedUmcfEngine.getHistoryDepth(),
    },
    hardwareBusDigestSha256,
  };

  const canonicalPayloadJson = canonicalizeJson(payload);
  const payloadBytes = new TextEncoder().encode(canonicalPayloadJson);
  const payloadSha256 = await computeSha256Hex(payloadBytes);

  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    kp.privateKey,
    payloadBytes
  );

  const dossier: SignedComplianceDossier = {
    payload,
    canonicalPayloadJson,
    payloadSha256,
    algorithm: 'ECDSA-P256-SHA256',
    publicKeyJwk: kp.publicJwk,
    publicKeyFingerprint: kp.fingerprint,
    signatureBase64: bytesToBase64(new Uint8Array(sigBuf)),
  };

  saveDossierToLedger(dossier);
  unifiedBenchSession.recordBenchMilestone({
    bench: 'Cryptographic Attestation',
    title: `Dossier ${payload.dossierId} Signed`,
    detail: `Signed dossier ${payload.dossierId} (${payloadSha256.slice(0, 12)})`,
    ok: true,
  });

  return dossier;
}

export async function verifyComplianceDossier(
  dossier: SignedComplianceDossier
): Promise<AttestationVerificationResult> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      return {
        valid: false,
        hashMatches: false,
        signatureValid: false,
        computedSha256: '',
        publicKeyFingerprint: '',
        reason: 'WebCrypto SubtleCrypto unavailable.',
      };
    }

    const recomputedCanonical = canonicalizeJson(dossier.payload);
    const payloadBytes = new TextEncoder().encode(recomputedCanonical);
    const computedSha256 = await computeSha256Hex(payloadBytes);
    const hashMatches =
      computedSha256 === dossier.payloadSha256 &&
      recomputedCanonical === dossier.canonicalPayloadJson;

    const pubKey = await subtle.importKey(
      'jwk',
      dossier.publicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['verify']
    );

    const fp = (
      await computeSha256Hex(new TextEncoder().encode(canonicalizeJson(dossier.publicKeyJwk)))
    ).slice(0, 16);

    const sigBytes = base64ToBytes(dossier.signatureBase64);
    const signatureValid = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sigBytes.slice().buffer,
      payloadBytes
    );

    const valid = hashMatches && signatureValid;
    return {
      valid,
      hashMatches,
      signatureValid,
      computedSha256,
      publicKeyFingerprint: fp,
      reason: valid
        ? `Cryptographic seal intact: SHA-256 & ECDSA-P256 signature verified (Key ${fp}).`
        : !hashMatches
          ? 'TAMPER ALERT: Payload hash mismatch against recorded canonical digest.'
          : 'TAMPER ALERT: ECDSA-P256 cryptographic signature failed verification.',
    };
  } catch (err: any) {
    return {
      valid: false,
      hashMatches: false,
      signatureValid: false,
      computedSha256: '',
      publicKeyFingerprint: '',
      reason: err?.message || 'Dossier verification failed.',
    };
  }
}

function saveDossierToLedger(dossier: SignedComplianceDossier): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const existing = loadStoredComplianceLedger();
    const updated = [dossier, ...existing].slice(0, 25);
    localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore quota errors
  }
}

export function loadStoredComplianceLedger(): SignedComplianceDossier[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LEDGER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SignedComplianceDossier[]) : [];
  } catch {
    return [];
  }
}
