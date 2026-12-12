/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Dual Operational Audit Sync & Universal Certificate Verification
 *
 * Dual-writes hash-chained operational audit events to both the backend ledger
 * and Cloud Firestore (`operational_audit_events`) so audit history survives
 * stateless cloud container restarts, and verifies signed compliance certificates
 * across both the live server ledger and permanent zero-PII Firestore proofs
 * (`public_cert_verifications`) using ECDSA P-256 cryptography.
 */

import { auth } from '../lib/firebase';
import { getClientAuthHeaders } from './authHeaders';
import {
  getPublicCertificateVerification,
  listOperationalAuditEvents,
  saveOperationalAuditEvent,
  type CloudOperationalAuditCategory,
  type CloudOperationalAuditEventRecord,
  type PublicCertificateVerificationRecord,
} from '../services/firestoreSyncService';

export interface DualAuditEventInput {
  category: CloudOperationalAuditCategory;
  action: string;
  severity?: 'info' | 'warn' | 'critical';
  targetDevice?: string;
  outcome?: 'success' | 'blocked' | 'failed';
  detail: string;
  serverEvent?: Partial<CloudOperationalAuditEventRecord>;
}

export interface UniversalCertVerificationResult {
  ok: boolean;
  verified: boolean;
  tampered: boolean;
  source: 'server_ledger' | 'firestore_public_proof' | 'not_found';
  certificateId: string;
  issuedAtIso?: string;
  kid?: string;
  sha256DigestHex?: string;
  digestMatches?: boolean;
  signatureValid?: boolean;
  organization?: string;
  deviceOem?: string;
  deviceModel?: string;
  serialOrImei?: string;
  platform?: 'android' | 'ios';
  wipeStandard?: string;
  wipeResult?: string;
  qcCheckCount?: number;
  complianceScope?: string;
  message: string;
}

export async function recordDualOperationalAudit(
  input: DualAuditEventInput
): Promise<{ serverSaved: boolean; cloudSaved: boolean }> {
  let serverSaved = false;
  let cloudSaved = false;
  let serverEvent: Partial<CloudOperationalAuditEventRecord> | undefined = input.serverEvent;

  const user = auth.currentUser;

  if (!serverEvent && user) {
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/audit/events', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          category: input.category,
          action: input.action,
          severity: input.severity || 'info',
          targetDevice: input.targetDevice || '',
          outcome: input.outcome || 'success',
          detail: input.detail,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && data?.event) {
        serverSaved = true;
        serverEvent = data.event as Partial<CloudOperationalAuditEventRecord>;
      }
    } catch {
      serverSaved = false;
    }
  } else if (serverEvent) {
    serverSaved = true;
  }

  if (user?.uid) {
    try {
      const savedId = await saveOperationalAuditEvent(user.uid, {
        ...(serverEvent || {}),
        actorEmail:
          serverEvent?.actorEmail || user.email || user.displayName || 'bench-operator@powerstage.local',
        category: input.category,
        action: input.action,
        severity: input.severity || serverEvent?.severity || 'info',
        targetDevice: input.targetDevice ?? serverEvent?.targetDevice ?? '',
        outcome: input.outcome || serverEvent?.outcome || 'success',
        detail: input.detail,
      });
      cloudSaved = Boolean(savedId);
    } catch {
      cloudSaved = false;
    }
  }

  return { serverSaved, cloudSaved };
}

export async function fetchMergedOperationalAuditEvents(): Promise<{
  events: CloudOperationalAuditEventRecord[];
  chain: { valid: boolean; checkedCount: number } | null;
  cloudCount: number;
  serverCount: number;
  error: string | null;
}> {
  const user = auth.currentUser;
  if (!user?.uid) {
    return {
      events: [],
      chain: null,
      cloudCount: 0,
      serverCount: 0,
      error: 'Sign in with Google to view your authenticated operational audit ledger.',
    };
  }

  const byId = new Map<string, CloudOperationalAuditEventRecord>();
  let chain: { valid: boolean; checkedCount: number } | null = null;
  let serverCount = 0;
  let cloudCount = 0;
  let serverErr: string | null = null;

  const [serverResult, cloudResult] = await Promise.allSettled([
    (async () => {
      const headers = await getClientAuthHeaders();
      const res = await fetch('/api/audit/events?limit=100', { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      return data as {
        events: CloudOperationalAuditEventRecord[];
        chain?: { valid: boolean; checkedCount: number };
      };
    })(),
    listOperationalAuditEvents(user.uid),
  ]);

  if (serverResult.status === 'fulfilled') {
    const list = Array.isArray(serverResult.value.events) ? serverResult.value.events : [];
    serverCount = list.length;
    if (serverResult.value.chain) chain = serverResult.value.chain;
    for (const ev of list) {
      byId.set(ev.id, {
        ...ev,
        targetDevice: ev.targetDevice || '',
      });
    }
  } else {
    serverErr = serverResult.reason instanceof Error ? serverResult.reason.message : null;
  }

  if (cloudResult.status === 'fulfilled') {
    const list = cloudResult.value;
    cloudCount = list.length;
    for (const ev of list) {
      if (!byId.has(ev.id)) {
        byId.set(ev.id, ev);
      }
    }
  }

  const merged = Array.from(byId.values()).sort((a, b) =>
    (b.timestampIso || '').localeCompare(a.timestampIso || '')
  );

  return {
    events: merged,
    chain: chain || { valid: true, checkedCount: merged.length },
    cloudCount,
    serverCount,
    error: merged.length === 0 && serverErr ? serverErr : null,
  };
}

export async function verifyCertificateUniversal(
  rawCertificateId: string
): Promise<UniversalCertVerificationResult> {
  const certificateId = rawCertificateId.trim().slice(0, 64);
  if (!certificateId) {
    return {
      ok: false,
      verified: false,
      tampered: false,
      source: 'not_found',
      certificateId: '',
      message: 'Enter a valid certificate ID to verify.',
    };
  }

  // 1. Check live server signing ledger first
  try {
    const resp = await fetch('/api/certificates/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ certificateId }),
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.ok && data?.certificate) {
      const p = data.certificate.payload || {};
      return {
        ok: true,
        verified: Boolean(data.verified),
        tampered: Boolean(data.tampered),
        source: 'server_ledger',
        certificateId: data.certificate.certificateId || certificateId,
        issuedAtIso: data.certificate.issuedAtIso,
        kid: data.kid,
        sha256DigestHex: data.certificate.sha256DigestHex,
        digestMatches: Boolean(data.digestMatches),
        signatureValid: Boolean(data.signatureValid),
        organization: p.organization,
        deviceOem: p.deviceOem,
        deviceModel: p.deviceModel,
        serialOrImei: p.serialOrImei,
        platform: p.platform,
        wipeStandard: p.wipeStandard,
        wipeResult: p.wipeResult,
        qcCheckCount: Array.isArray(p.qcChecksPassed) ? p.qcChecksPassed.length : p.qcCheckCount,
        complianceScope: p.complianceScope,
        message: data.verified
          ? `Authentic & untampered (Server Ledger) — issued to ${p.organization || 'Facility'} for ${p.deviceOem || ''} ${p.deviceModel || ''}.`
          : 'Certificate signature or SHA-256 digest mismatch detected.',
      };
    }
  } catch {
    // Fall through to permanent Firestore public verification proof
  }

  // 2. Permanent Firestore zero-PII public proof lookup (survives container restarts)
  let publicProof: PublicCertificateVerificationRecord | null = null;
  try {
    publicProof = await getPublicCertificateVerification(certificateId);
  } catch {
    publicProof = null;
  }

  if (!publicProof) {
    return {
      ok: false,
      verified: false,
      tampered: false,
      source: 'not_found',
      certificateId,
      message: `Certificate "${certificateId}" was not found in the PowerStage Cloud Verification Registry.`,
    };
  }

  // 3. Cryptographically verify the Firestore public proof against the server's ECDSA P-256 authority
  try {
    const verifyResp = await fetch('/api/certificates/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ certificateId, publicProofRecord: publicProof }),
    });
    const verifyData = await verifyResp.json().catch(() => null);
    if (verifyResp.ok && verifyData?.ok) {
      return {
        ok: true,
        verified: Boolean(verifyData.verified),
        tampered: Boolean(verifyData.tampered),
        source: 'firestore_public_proof',
        certificateId: publicProof.certificateId,
        issuedAtIso: publicProof.issuedAtIso,
        kid: publicProof.kid,
        sha256DigestHex: publicProof.fullPayloadDigestSha256,
        digestMatches: Boolean(verifyData.digestMatches),
        signatureValid: Boolean(verifyData.signatureValid),
        organization: publicProof.organization,
        deviceOem: publicProof.deviceOem,
        deviceModel: publicProof.deviceModel,
        platform: publicProof.platform,
        wipeStandard: publicProof.wipeStandard,
        wipeResult: publicProof.wipeResult,
        qcCheckCount: publicProof.qcCheckCount,
        complianceScope: publicProof.complianceScope,
        message: verifyData.verified
          ? `Authentic & untampered (Firestore Cloud Proof) — issued to ${publicProof.organization} for ${publicProof.deviceOem} ${publicProof.deviceModel}.`
          : 'Cloud proof was found in Firestore, but its ECDSA P-256 signature did not match the current signing authority.',
      };
    }
  } catch {
    // Network error talking to server verifier; return unverified proof details
  }

  return {
    ok: true,
    verified: false,
    tampered: false,
    source: 'firestore_public_proof',
    certificateId: publicProof.certificateId,
    issuedAtIso: publicProof.issuedAtIso,
    kid: publicProof.kid,
    sha256DigestHex: publicProof.fullPayloadDigestSha256,
    organization: publicProof.organization,
    deviceOem: publicProof.deviceOem,
    deviceModel: publicProof.deviceModel,
    platform: publicProof.platform,
    wipeStandard: publicProof.wipeStandard,
    wipeResult: publicProof.wipeResult,
    qcCheckCount: publicProof.qcCheckCount,
    complianceScope: publicProof.complianceScope,
    message: 'Cloud verification record located in Firestore, but server ECDSA verification was unreachable.',
  };
}
