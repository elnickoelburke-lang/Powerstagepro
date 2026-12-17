/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Durable File-Backed Server Persistence Store
 * Confines all runtime state files strictly inside `.powerstage-data/`
 * so vendor signing keys, CRL revocations, server diagnostic logs,
 * checkout order receipts, and Switchboard room metadata survive restarts.
 */

import fs from 'node:fs';
import path from 'node:path';

export const DURABLE_DATA_DIR = path.resolve(process.cwd(), '.powerstage-data');

function resolveConfinedDataFile(filename: string): string {
  const cleanName = path.basename(filename);
  if (!cleanName || cleanName === '.' || cleanName === '..') {
    throw new Error(`Invalid durable store filename: "${filename}"`);
  }
  const resolved = path.resolve(DURABLE_DATA_DIR, cleanName);
  if (!resolved.startsWith(DURABLE_DATA_DIR + path.sep)) {
    throw new Error(`Path traversal rejected for durable store: "${filename}"`);
  }
  return resolved;
}

export function readDurableJson<T>(filename: string, fallback: T): T {
  try {
    const filePath = resolveConfinedDataFile(filename);
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeDurableJson(
  filename: string,
  value: unknown,
  options?: { restrictedMode?: boolean }
): boolean {
  try {
    const filePath = resolveConfinedDataFile(filename);
    fs.mkdirSync(DURABLE_DATA_DIR, { recursive: true });
    const serialized = JSON.stringify(value, null, 2);
    const tmpPath = resolveConfinedDataFile(`${path.basename(filename)}.tmp`);
    fs.writeFileSync(tmpPath, serialized, {
      encoding: 'utf8',
      mode: options?.restrictedMode ? 0o600 : 0o644,
    });
    fs.renameSync(tmpPath, filePath);
    if (options?.restrictedMode) {
      try {
        fs.chmodSync(filePath, 0o600);
      } catch {
        // Ignore on filesystems without POSIX permissions
      }
    }
    return true;
  } catch {
    return false;
  }
}

export interface PersistedVendorSigningKeypair {
  privateJwk: JsonWebKey;
  publicJwk: JsonWebKey;
  kid: string;
  createdAtIso: string;
}

export interface PersistedCheckoutOrder {
  orderId: string;
  stripeSessionId?: string;
  planId: string;
  tier: string;
  uid?: string;
  email?: string;
  isSandbox: boolean;
  amountCents?: number;
  createdAtIso: string;
}

export interface PersistedSwitchboardRoomRecord {
  room: string;
  lastActiveIso: string;
  recentPeerCount: number;
  recentDevices: string[];
}

export interface LabQaMatrixEntry {
  deviceKey: string;
  oem: string;
  model: string;
  transport: string;
  signedOffBy: string;
  signedOffAtIso: string;
  passedChecks: string[];
  notes: string;
}

export interface SignedComplianceCertificateRecord {
  certificateId: string;
  issuedAtIso: string;
  kid: string;
  sha256DigestHex: string;
  signatureBase64Url: string;
  canonicalPayloadJson: string;
  payload: {
    certificateId: string;
    issuedAtIso: string;
    organization: string;
    technician: string;
    deviceOem: string;
    deviceModel: string;
    serialOrImei: string;
    platform: 'android' | 'ios';
    wipeStandard: string;
    wipeResult: 'PASS' | 'VERIFIED_READY';
    qcChecksPassed: string[];
    ownerConsentAttested: true;
    complianceScope: string;
  };
  publicProof?: {
    canonicalPublicJson: string;
    publicSha256Hex: string;
    publicSignatureBase64Url: string;
  };
}

export interface OperationalAuditRecord {
  id: string;
  timestampIso: string;
  actorEmail: string;
  actorUid?: string;
  category:
    | 'hardware_action'
    | 'firmware_safety'
    | 'certificate'
    | 'apple_mdm'
    | 'licensing'
    | 'qa_signoff'
    | 'webhook'
    | 'recovery_triage'
    | 'security';
  action: string;
  severity: 'info' | 'warn' | 'critical';
  targetDevice?: string;
  outcome: 'success' | 'blocked' | 'failed';
  detail: string;
  prevDigestSha256: string;
  entryDigestSha256: string;
}

export interface PersistedFleetWebhookRecord {
  id: string;
  name: string;
  url: string;
  events: string[];
  secret?: string;
  enabled: boolean;
  createdAtIso: string;
  lastDeliveryAtIso?: string;
  lastStatusCode?: number;
  lastDeliveryOk?: boolean;
  lastError?: string;
}

export const DURABLE_FILES = {
  VENDOR_SIGNING_KEY: 'vendor-signing-key.json',
  REVOKED_JTIS: 'revoked-jtis.json',
  SERVER_LOGS: 'server-logs.json',
  CHECKOUT_ORDERS: 'checkout-orders.json',
  SWITCHBOARD_ROOMS: 'switchboard-rooms.json',
  LAB_QA_MATRIX: 'lab-qa-matrix.json',
  SIGNED_CERTIFICATES: 'signed-certificates.json',
  OPERATIONAL_AUDIT: 'operational-audit.json',
  FLEET_WEBHOOKS: 'fleet-webhooks.json',
  RESOURCE_ARBITRATION: 'resource-arbitration.json',
} as const;
