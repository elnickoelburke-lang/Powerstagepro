/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { KnownGoodHashLedgerRecord } from '../utils/ufdMasterLedgerEngine';
import type { MobileThreatPostureReport, ThreatCategoryId, PostureSeverity } from '../utils/mobileThreatPostureEngine';

// ============================================================================
// Volumetric Bounds Matching firebase-blueprint.json & firestore.rules
// ============================================================================

export function sanitizeFirestoreDocId(raw: string, prefix = 'doc'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  if (cleaned.length > 0 && /^[a-zA-Z0-9_\-]+$/.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}_${Date.now()}`;
}

function clampString(val: unknown, fallback: string, maxLen: number): string {
  const s = typeof val === 'string' ? val.trim() : '';
  if (!s) return fallback.slice(0, maxLen);
  return s.slice(0, maxLen);
}

function clampOptionalString(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function sanitizeSha256(val: unknown): string | null {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return /^[a-f0-9]{64}$/.test(s) ? s : null;
}

function sanitizeMd5(val: unknown): string {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return /^[a-f0-9]{32}$/.test(s) ? s : '';
}

export const BOOTSTRAP_ADMIN_EMAIL = 'elnickoelburke@gmail.com';

const EMAIL_KEY_REGEX = /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/;
const DOMAIN_REGEX = /^[a-z0-9.\-]+\.[a-z]{2,}$/;

export function sanitizeEmailKey(raw: unknown): string | null {
  const cleaned = typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, 160) : '';
  if (cleaned.length < 3 || !EMAIL_KEY_REGEX.test(cleaned)) return null;
  return cleaned;
}

export function sanitizeEmailList(raw: unknown, maxCount = 25): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const email = sanitizeEmailKey(item);
    if (email && !seen.has(email)) {
      seen.add(email);
      out.push(email);
      if (out.length >= maxCount) break;
    }
  }
  return out;
}

export function sanitizeDomainList(raw: unknown, maxCount = 10): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned =
      typeof item === 'string'
        ? item.trim().toLowerCase().replace(/^@+/, '').slice(0, 100)
        : '';
    if (cleaned.length >= 3 && DOMAIN_REGEX.test(cleaned) && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= maxCount) break;
    }
  }
  return out;
}

// ============================================================================
// 1. Known-Good Forensic Acquisition Master Hash Ledger
// ============================================================================

export function sanitizeMasterLedgerPayload(
  uid: string,
  record: KnownGoodHashLedgerRecord
) {
  const safeId = sanitizeFirestoreDocId(record.id, 'mled');
  const safeSha = sanitizeSha256(record.expectedSha256);
  if (!safeSha) return null;

  const allowedSources: KnownGoodHashLedgerRecord['source'][] = [
    'live_acquisition',
    'imported_ledger',
    'examiner_enrolled',
  ];
  const safeSource = allowedSources.includes(record.source)
    ? record.source
    : 'examiner_enrolled';

  return {
    id: safeId,
    ownerUid: uid,
    caseNumber: clampString(record.caseNumber, 'CASE-BASELINE', 80),
    imei: clampOptionalString(record.imei, 32),
    deviceModel: clampString(record.deviceModel, 'Android Handset', 120),
    extractionFile: clampOptionalString(record.extractionFile, 180),
    extractionType: clampOptionalString(record.extractionType, 100),
    expectedSha256: safeSha,
    expectedMd5: sanitizeMd5(record.expectedMd5),
    expectedBytes: Math.max(0, Math.min(1099511627776, Number(record.expectedBytes) || 0)),
    recordedAtIso: clampString(record.recordedAtIso, new Date().toISOString(), 64),
    source: safeSource,
    operator: clampString(record.operator, 'Forensic Examiner', 100),
  };
}

export function subscribeMasterLedgerRecords(
  uid: string,
  onRecords: (records: KnownGoodHashLedgerRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'master_ledger_records';
  const q = query(collection(db, colPath), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const next: KnownGoodHashLedgerRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          caseNumber: String(data.caseNumber || ''),
          imei: String(data.imei || ''),
          deviceModel: String(data.deviceModel || ''),
          extractionFile: String(data.extractionFile || ''),
          extractionType: String(data.extractionType || ''),
          expectedSha256: String(data.expectedSha256 || ''),
          expectedMd5: String(data.expectedMd5 || ''),
          expectedBytes: Number(data.expectedBytes || 0),
          recordedAtIso: String(data.recordedAtIso || ''),
          source: data.source || 'examiner_enrolled',
          operator: String(data.operator || ''),
        };
      });
      next.sort((a, b) => (b.recordedAtIso || '').localeCompare(a.recordedAtIso || ''));
      onRecords(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export async function saveMasterLedgerRecord(
  uid: string,
  record: KnownGoodHashLedgerRecord
): Promise<void> {
  const sanitized = sanitizeMasterLedgerPayload(uid, record);
  if (!sanitized) return;

  const docPath = `master_ledger_records/${sanitized.id}`;
  const docRef = doc(db, 'master_ledger_records', sanitized.id);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        caseNumber: sanitized.caseNumber,
        deviceModel: sanitized.deviceModel,
        extractionFile: sanitized.extractionFile,
        operator: sanitized.operator,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

export async function deleteMasterLedgerRecord(recordId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(recordId, 'mled');
  const docPath = `master_ledger_records/${safeId}`;
  try {
    await deleteDoc(doc(db, 'master_ledger_records', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 2. LMS Curriculum Progress & Quiz Assessments
// ============================================================================

export interface SyncedLmsProgress {
  learnerName: string;
  learnerRole: string;
  badgeId: string;
  completedLessons: string[];
  quizScores: Record<string, { scorePct: number; passed: boolean; completedAt: string }>;
  notesByLesson: Record<string, string>;
}

export function sanitizeLmsProgressPayload(uid: string, progress: SyncedLmsProgress) {
  const safeLessons = (Array.isArray(progress.completedLessons) ? progress.completedLessons : [])
    .slice(0, 100)
    .map((id) => clampString(id, '', 64))
    .filter(Boolean);

  const safeQuizzes: Record<string, { scorePct: number; passed: boolean; completedAt: string }> = {};
  for (const [k, v] of Object.entries(progress.quizScores || {}).slice(0, 50)) {
    const key = clampString(k, '', 64);
    if (!key) continue;
    safeQuizzes[key] = {
      scorePct: Math.max(0, Math.min(100, Math.round(Number(v?.scorePct) || 0))),
      passed: Boolean(v?.passed),
      completedAt: clampString(v?.completedAt, new Date().toISOString(), 64),
    };
  }

  const safeNotes: Record<string, string> = {};
  for (const [k, v] of Object.entries(progress.notesByLesson || {}).slice(0, 100)) {
    const key = clampString(k, '', 64);
    if (!key) continue;
    safeNotes[key] = clampOptionalString(v, 2000);
  }

  return {
    ownerUid: uid,
    learnerName: clampString(progress.learnerName, 'Nicholas Burke', 80),
    learnerRole: clampString(progress.learnerRole, 'Lead Staging & DFIR Engineer', 100),
    badgeId: clampString(progress.badgeId, 'PS-ENG-001', 40),
    completedLessons: safeLessons,
    quizScores: safeQuizzes,
    notesByLesson: safeNotes,
  };
}

export function subscribeLmsProgress(
  uid: string,
  onProgress: (progress: SyncedLmsProgress | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const docPath = `lms_progress/${uid}`;
  const docRef = doc(db, 'lms_progress', uid);

  return onSnapshot(
    docRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onProgress(null);
        return;
      }
      const data = snapshot.data();
      onProgress({
        learnerName: String(data.learnerName || 'Nicholas Burke'),
        learnerRole: String(data.learnerRole || 'Lead Staging & DFIR Engineer'),
        badgeId: String(data.badgeId || 'PS-ENG-001'),
        completedLessons: Array.isArray(data.completedLessons) ? data.completedLessons.map(String) : [],
        quizScores: (data.quizScores as SyncedLmsProgress['quizScores']) || {},
        notesByLesson: (data.notesByLesson as Record<string, string>) || {},
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export async function saveLmsProgress(
  uid: string,
  progress: SyncedLmsProgress
): Promise<void> {
  const docPath = `lms_progress/${uid}`;
  const docRef = doc(db, 'lms_progress', uid);
  const sanitized = sanitizeLmsProgressPayload(uid, progress);

  let existingSnap;
  try {
    existingSnap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        learnerName: sanitized.learnerName,
        learnerRole: sanitized.learnerRole,
        badgeId: sanitized.badgeId,
        completedLessons: sanitized.completedLessons,
        quizScores: sanitized.quizScores,
        notesByLesson: sanitized.notesByLesson,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

// ============================================================================
// 3. Mobile Threat Posture Audits
// ============================================================================

export interface StoredPostureAudit extends MobileThreatPostureReport {
  id: string;
}

const VALID_SEVERITIES: PostureSeverity[] = ['PASS', 'WARN', 'CRITICAL'];

export function sanitizePostureAuditPayload(
  uid: string,
  auditId: string,
  report: MobileThreatPostureReport
) {
  const safeId = sanitizeFirestoreDocId(auditId, 'audit');
  const safeSha = sanitizeSha256(report.reportSha256);
  if (!safeSha) return null;

  const normSev = (s: unknown): PostureSeverity =>
    VALID_SEVERITIES.includes(s as PostureSeverity) ? (s as PostureSeverity) : 'WARN';

  const cat: Record<ThreatCategoryId, PostureSeverity> = {
    overlay: normSev(report.categoryStatus?.overlay),
    usb_physical: normSev(report.categoryStatus?.usb_physical),
    zero_click: normSev(report.categoryStatus?.zero_click),
  };

  const safeFindings = (Array.isArray(report.findings) ? report.findings : [])
    .slice(0, 30)
    .map((f) => ({
      id: clampString(f.id, 'probe', 64),
      category: f.category,
      title: clampString(f.title, 'Security Probe', 160),
      command: clampOptionalString(f.command, 400),
      observedValue: clampOptionalString(f.observedValue, 500),
      severity: normSev(f.severity),
      explanation: clampOptionalString(f.explanation, 500),
      ...(f.remediationCmd ? { remediationCmd: clampOptionalString(f.remediationCmd, 400) } : {}),
    }));

  return {
    id: safeId,
    ownerUid: uid,
    auditedAtIso: clampString(report.auditedAtIso, new Date().toISOString(), 64),
    deviceModel: clampString(report.deviceModel, 'Android Device', 120),
    executionMode: 'LIVE_USB_SILICON' as const,
    overallScore: Math.max(0, Math.min(100, Math.round(Number(report.overallScore) || 0))),
    categoryStatus: cat,
    findings: safeFindings,
    remediationScript: clampOptionalString(report.remediationScript, 4000),
    reportSha256: safeSha,
  };
}

export function subscribePostureAudits(
  uid: string,
  onAudits: (audits: StoredPostureAudit[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'posture_audits';
  const q = query(collection(db, colPath), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const next: StoredPostureAudit[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          auditedAtIso: String(data.auditedAtIso || ''),
          deviceModel: String(data.deviceModel || ''),
          executionMode: 'LIVE_USB_SILICON',
          overallScore: Number(data.overallScore ?? 0),
          categoryStatus: data.categoryStatus || {
            overlay: 'WARN',
            usb_physical: 'WARN',
            zero_click: 'WARN',
          },
          findings: Array.isArray(data.findings) ? data.findings : [],
          remediationScript: String(data.remediationScript || ''),
          reportSha256: String(data.reportSha256 || ''),
        };
      });
      next.sort((a, b) => (b.auditedAtIso || '').localeCompare(a.auditedAtIso || ''));
      onAudits(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export async function savePostureAuditReport(
  uid: string,
  report: MobileThreatPostureReport
): Promise<string | null> {
  const rawId = `audit_${Date.now()}_${report.reportSha256.slice(0, 8)}`;
  const sanitized = sanitizePostureAuditPayload(uid, rawId, report);
  if (!sanitized) return null;

  const docPath = `posture_audits/${sanitized.id}`;
  const docRef = doc(db, 'posture_audits', sanitized.id);

  try {
    await setDoc(docRef, {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
  return sanitized.id;
}

export async function deletePostureAuditReport(auditId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(auditId, 'audit');
  const docPath = `posture_audits/${safeId}`;
  try {
    await deleteDoc(doc(db, 'posture_audits', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 4. Examiner Saved Forensic SQL Queries
// ============================================================================

export interface SyncedSavedSqlQuery {
  id: string;
  name: string;
  sql: string;
  databaseFile: string;
  createdAtIso: string;
}

export function sanitizeSavedSqlQueryPayload(
  uid: string,
  entry: SyncedSavedSqlQuery
) {
  const safeId = sanitizeFirestoreDocId(entry.id, 'sqlq');
  const name = clampString(entry.name, 'Forensic Query', 120);
  const sql = clampString(entry.sql, '', 4000);
  if (!sql) return null;

  return {
    id: safeId,
    ownerUid: uid,
    name,
    sql,
    databaseFile: clampOptionalString(entry.databaseFile, 160),
    createdAtIso: clampString(entry.createdAtIso, new Date().toISOString(), 64),
  };
}

export function subscribeSavedSqlQueries(
  uid: string,
  onQueries: (queries: SyncedSavedSqlQuery[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'saved_sql_queries';
  const q = query(collection(db, colPath), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const next: SyncedSavedSqlQuery[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          name: String(data.name || ''),
          sql: String(data.sql || ''),
          databaseFile: String(data.databaseFile || ''),
          createdAtIso: String(data.createdAtIso || ''),
        };
      });
      next.sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
      onQueries(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export async function saveSavedSqlQuery(
  uid: string,
  entry: SyncedSavedSqlQuery
): Promise<string | null> {
  const sanitized = sanitizeSavedSqlQueryPayload(uid, entry);
  if (!sanitized) return null;

  const docPath = `saved_sql_queries/${sanitized.id}`;
  const docRef = doc(db, 'saved_sql_queries', sanitized.id);

  try {
    await setDoc(docRef, {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
  return sanitized.id;
}

export async function deleteSavedSqlQuery(queryId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(queryId, 'sqlq');
  const docPath = `saved_sql_queries/${safeId}`;
  try {
    await deleteDoc(doc(db, 'saved_sql_queries', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 5. Encrypted Evidence Archive Chain-of-Custody Manifests
// ============================================================================

export interface SyncedArchiveManifest {
  id: string;
  caseNumber: string;
  fileName: string;
  mimeType: string;
  plaintextSha256: string;
  plaintextBytes: number;
  ciphertextBytes: number;
  kdf: 'PBKDF2-SHA256+HKDF-SHA256' | 'HKDF-SHA256';
  aad: string;
  createdAtUtc: string;
}

export function sanitizeArchiveManifestPayload(
  uid: string,
  manifest: SyncedArchiveManifest
) {
  const safeId = sanitizeFirestoreDocId(manifest.id, 'arch');
  const safeSha = sanitizeSha256(manifest.plaintextSha256);
  if (!safeSha) return null;

  const safeKdf: SyncedArchiveManifest['kdf'] =
    manifest.kdf === 'HKDF-SHA256' ? 'HKDF-SHA256' : 'PBKDF2-SHA256+HKDF-SHA256';

  return {
    id: safeId,
    ownerUid: uid,
    caseNumber: clampString(manifest.caseNumber, 'CASE-ARCHIVE', 80),
    fileName: clampString(manifest.fileName, 'evidence.bin', 180),
    mimeType: clampString(manifest.mimeType, 'application/octet-stream', 100),
    plaintextSha256: safeSha,
    plaintextBytes: Math.max(0, Math.min(1099511627776, Math.round(Number(manifest.plaintextBytes) || 0))),
    ciphertextBytes: Math.max(0, Math.min(1099511627776, Math.round(Number(manifest.ciphertextBytes) || 0))),
    kdf: safeKdf,
    aad: clampString(manifest.aad, 'POWERSTAGE-PRO-ARCHIVE', 240),
    createdAtUtc: clampString(manifest.createdAtUtc, new Date().toISOString(), 64),
  };
}

export function subscribeArchiveManifests(
  uid: string,
  onManifests: (manifests: SyncedArchiveManifest[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'encrypted_archive_manifests';
  const q = query(collection(db, colPath), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const next: SyncedArchiveManifest[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          caseNumber: String(data.caseNumber || ''),
          fileName: String(data.fileName || ''),
          mimeType: String(data.mimeType || 'application/octet-stream'),
          plaintextSha256: String(data.plaintextSha256 || ''),
          plaintextBytes: Number(data.plaintextBytes || 0),
          ciphertextBytes: Number(data.ciphertextBytes || 0),
          kdf: data.kdf === 'HKDF-SHA256' ? 'HKDF-SHA256' : 'PBKDF2-SHA256+HKDF-SHA256',
          aad: String(data.aad || ''),
          createdAtUtc: String(data.createdAtUtc || ''),
        };
      });
      next.sort((a, b) => (b.createdAtUtc || '').localeCompare(a.createdAtUtc || ''));
      onManifests(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export async function saveArchiveManifest(
  uid: string,
  manifest: SyncedArchiveManifest
): Promise<string | null> {
  const sanitized = sanitizeArchiveManifestPayload(uid, manifest);
  if (!sanitized) return null;

  const docPath = `encrypted_archive_manifests/${sanitized.id}`;
  const docRef = doc(db, 'encrypted_archive_manifests', sanitized.id);

  try {
    await setDoc(docRef, {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
  return sanitized.id;
}

export async function deleteArchiveManifest(manifestId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(manifestId, 'arch');
  const docPath = `encrypted_archive_manifests/${safeId}`;
  try {
    await deleteDoc(doc(db, 'encrypted_archive_manifests', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 6. Workspace Compliance & Relay Receipts
// ============================================================================

export type WorkspaceRecordType = 'nist_erasure' | 'qc_audit' | 'outreach_receipt' | 'webhook_event';

export interface SyncedWorkspaceRecord {
  id: string;
  recordType: WorkspaceRecordType;
  title: string;
  referenceId: string;
  digestSha256: string;
  summary: string;
  recordedAtIso: string;
  sharedWithEmails?: string[];
}

const VALID_WORKSPACE_TYPES: WorkspaceRecordType[] = [
  'nist_erasure',
  'qc_audit',
  'outreach_receipt',
  'webhook_event',
];

export function sanitizeWorkspaceRecordPayload(
  uid: string,
  record: SyncedWorkspaceRecord
) {
  const safeId = sanitizeFirestoreDocId(record.id, 'wrec');
  const safeSha = sanitizeSha256(record.digestSha256);
  if (!safeSha) return null;

  const safeType: WorkspaceRecordType = VALID_WORKSPACE_TYPES.includes(record.recordType)
    ? record.recordType
    : 'qc_audit';

  const safeShared = sanitizeEmailList(record.sharedWithEmails, 25);

  return {
    id: safeId,
    ownerUid: uid,
    recordType: safeType,
    title: clampString(record.title, 'Workspace Compliance Record', 140),
    referenceId: clampString(record.referenceId, 'REF-000', 120),
    digestSha256: safeSha,
    summary: clampString(record.summary, 'Verified telemetry digest', 400),
    recordedAtIso: clampString(record.recordedAtIso, new Date().toISOString(), 64),
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
  };
}

export function subscribeWorkspaceRecords(
  uid: string,
  onRecords: (records: SyncedWorkspaceRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'workspace_records';
  const q = query(collection(db, colPath), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const next: SyncedWorkspaceRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        const rType = VALID_WORKSPACE_TYPES.includes(data.recordType)
          ? (data.recordType as WorkspaceRecordType)
          : 'qc_audit';
        return {
          id: String(data.id || d.id),
          recordType: rType,
          title: String(data.title || ''),
          referenceId: String(data.referenceId || ''),
          digestSha256: String(data.digestSha256 || ''),
          summary: String(data.summary || ''),
          recordedAtIso: String(data.recordedAtIso || ''),
        };
      });
      next.sort((a, b) => (b.recordedAtIso || '').localeCompare(a.recordedAtIso || ''));
      onRecords(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );
}

export async function saveWorkspaceRecord(
  uid: string,
  record: SyncedWorkspaceRecord
): Promise<string | null> {
  const sanitized = sanitizeWorkspaceRecordPayload(uid, record);
  if (!sanitized) return null;

  const docPath = `workspace_records/${sanitized.id}`;
  const docRef = doc(db, 'workspace_records', sanitized.id);

  try {
    await setDoc(docRef, {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
  return sanitized.id;
}

export async function deleteWorkspaceRecord(recordId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(recordId, 'wrec');
  const docPath = `workspace_records/${safeId}`;
  try {
    await deleteDoc(doc(db, 'workspace_records', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 8. Cloud Fleet Pallet / Batch Tracker & Persistent Device Inventory
// ============================================================================

export type FleetStagingMethod =
  | 'six_tap_qr'
  | 'webusb_adb'
  | 'cloud_relay_adb'
  | 'local_bridge_adb'
  | 'zebra_stagenow'
  | 'afw_code'
  | 'zero_touch';

export type FleetBatchStatus = 'active' | 'completed' | 'archived';
export type FleetDeviceStatus = 'staged' | 'verified' | 'failed' | 'quarantined';

export interface FleetBatchRecord {
  id: string;
  ownerUid?: string;
  batchCode: string;
  siteName: string;
  oemProfileId: string;
  oemProfileName: string;
  targetCount: number;
  stagingMethod: FleetStagingMethod;
  status: FleetBatchStatus;
  notes: string;
  sharedWithEmails?: string[];
}

export interface FleetDeviceInventoryRecord {
  id: string;
  ownerUid?: string;
  batchId: string;
  batchCode: string;
  serialNumber: string;
  imei: string;
  deviceModel: string;
  manufacturer: string;
  oemProfileId: string;
  androidVersion: string;
  stagingMethod: FleetStagingMethod;
  status: FleetDeviceStatus;
  technician: string;
  receiptId: string;
  receiptSha256: string;
  notes: string;
  stagedAtIso: string;
  sharedWithEmails?: string[];
}

const VALID_FLEET_STAGING_METHODS: FleetStagingMethod[] = [
  'six_tap_qr',
  'webusb_adb',
  'cloud_relay_adb',
  'local_bridge_adb',
  'zebra_stagenow',
  'afw_code',
  'zero_touch',
];

const VALID_FLEET_BATCH_STATUSES: FleetBatchStatus[] = ['active', 'completed', 'archived'];
const VALID_FLEET_DEVICE_STATUSES: FleetDeviceStatus[] = [
  'staged',
  'verified',
  'failed',
  'quarantined',
];

function sanitizeOptionalDocId(raw: unknown): string {
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128) : '';
  return cleaned && /^[a-zA-Z0-9_\-]+$/.test(cleaned) ? cleaned : '';
}

function sanitizeOptionalSha256(val: unknown): string {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return /^[a-f0-9]{64}$/.test(s) ? s : '';
}

export function sanitizeFleetBatchPayload(uid: string, batch: FleetBatchRecord) {
  const safeId = sanitizeFirestoreDocId(batch.id || batch.batchCode, 'batch');
  const safeBatchCode = clampString(batch.batchCode, '', 64);
  if (!safeBatchCode) return null;

  const safeMethod = VALID_FLEET_STAGING_METHODS.includes(batch.stagingMethod)
    ? batch.stagingMethod
    : 'six_tap_qr';
  const safeStatus = VALID_FLEET_BATCH_STATUSES.includes(batch.status)
    ? batch.status
    : 'active';
  const parsedTarget = Math.round(Number(batch.targetCount) || 1);
  const safeTargetCount = Math.max(1, Math.min(100000, parsedTarget));
  const safeShared = sanitizeEmailList(batch.sharedWithEmails, 25);

  return {
    id: safeId,
    ownerUid: uid,
    batchCode: safeBatchCode,
    siteName: clampString(batch.siteName, 'Primary Staging Bench', 120),
    oemProfileId: clampString(batch.oemProfileId, 'universal-android', 80),
    oemProfileName: clampString(batch.oemProfileName, 'Universal Android', 120),
    targetCount: safeTargetCount,
    stagingMethod: safeMethod,
    status: safeStatus,
    notes: clampOptionalString(batch.notes, 400),
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
  };
}

export function sanitizeFleetDevicePayload(uid: string, device: FleetDeviceInventoryRecord) {
  const safeId = sanitizeFirestoreDocId(device.id || `dev_${device.serialNumber}`, 'dev');
  const safeSerial = clampString(device.serialNumber, '', 80);
  if (!safeSerial) return null;

  const safeMethod = VALID_FLEET_STAGING_METHODS.includes(device.stagingMethod)
    ? device.stagingMethod
    : 'webusb_adb';
  const safeStatus = VALID_FLEET_DEVICE_STATUSES.includes(device.status)
    ? device.status
    : 'staged';
  const safeShared = sanitizeEmailList(device.sharedWithEmails, 25);

  return {
    id: safeId,
    ownerUid: uid,
    batchId: sanitizeOptionalDocId(device.batchId),
    batchCode: clampOptionalString(device.batchCode, 64),
    serialNumber: safeSerial,
    imei: clampOptionalString(device.imei, 32),
    deviceModel: clampString(device.deviceModel, 'Android Device', 120),
    manufacturer: clampString(device.manufacturer, 'Generic', 80),
    oemProfileId: clampString(device.oemProfileId, 'universal-android', 80),
    androidVersion: clampOptionalString(device.androidVersion, 40),
    stagingMethod: safeMethod,
    status: safeStatus,
    technician: clampString(device.technician, 'Bench Operator', 100),
    receiptId: clampOptionalString(device.receiptId, 80),
    receiptSha256: sanitizeOptionalSha256(device.receiptSha256),
    notes: clampOptionalString(device.notes, 400),
    stagedAtIso: clampString(device.stagedAtIso, new Date().toISOString(), 64),
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
  };
}

function mapFleetBatchDoc(id: string, data: Record<string, unknown>): FleetBatchRecord {
  return {
    id: String(data.id || id),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    batchCode: String(data.batchCode || ''),
    siteName: String(data.siteName || ''),
    oemProfileId: String(data.oemProfileId || ''),
    oemProfileName: String(data.oemProfileName || ''),
    targetCount: Number(data.targetCount || 1),
    stagingMethod: VALID_FLEET_STAGING_METHODS.includes(data.stagingMethod as FleetStagingMethod)
      ? (data.stagingMethod as FleetStagingMethod)
      : 'six_tap_qr',
    status: VALID_FLEET_BATCH_STATUSES.includes(data.status as FleetBatchStatus)
      ? (data.status as FleetBatchStatus)
      : 'active',
    notes: String(data.notes || ''),
    sharedWithEmails: sanitizeEmailList(data.sharedWithEmails, 25),
  };
}

export function subscribeFleetBatches(
  uid: string,
  onBatches: (batches: FleetBatchRecord[]) => void,
  userEmail?: string | null,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'fleet_batches';
  const ownedMap = new Map<string, FleetBatchRecord>();
  const sharedMap = new Map<string, FleetBatchRecord>();

  const emitMerged = () => {
    const merged = new Map<string, FleetBatchRecord>(sharedMap);
    for (const [k, v] of ownedMap.entries()) {
      merged.set(k, v);
    }
    const next = Array.from(merged.values());
    next.sort((a, b) => a.batchCode.localeCompare(b.batchCode));
    onBatches(next);
  };

  const qOwned = query(collection(db, colPath), where('ownerUid', '==', uid));
  const unsubOwned = onSnapshot(
    qOwned,
    (snapshot) => {
      ownedMap.clear();
      for (const d of snapshot.docs) {
        ownedMap.set(d.id, mapFleetBatchDoc(d.id, d.data() as Record<string, unknown>));
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );

  const safeEmail = sanitizeEmailKey(userEmail);
  let unsubShared: Unsubscribe | null = null;
  if (safeEmail) {
    const qShared = query(
      collection(db, colPath),
      where('sharedWithEmails', 'array-contains', safeEmail)
    );
    unsubShared = onSnapshot(
      qShared,
      (snapshot) => {
        sharedMap.clear();
        for (const d of snapshot.docs) {
          sharedMap.set(d.id, mapFleetBatchDoc(d.id, d.data() as Record<string, unknown>));
        }
        emitMerged();
      },
      () => {
        // Ignore shared-query rejection if user has no shared records yet
      }
    );
  }

  return () => {
    unsubOwned();
    if (unsubShared) unsubShared();
  };
}

export async function saveFleetBatch(
  uid: string,
  batch: FleetBatchRecord
): Promise<string | null> {
  const sanitized = sanitizeFleetBatchPayload(uid, batch);
  if (!sanitized) return null;

  const docPath = `fleet_batches/${sanitized.id}`;
  const docRef = doc(db, 'fleet_batches', sanitized.id);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        siteName: sanitized.siteName,
        targetCount: sanitized.targetCount,
        notes: sanitized.notes,
        status: sanitized.status,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
  return sanitized.id;
}

export async function updateFleetBatchStatus(
  batchId: string,
  status: FleetBatchStatus
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(batchId, 'batch');
  const safeStatus = VALID_FLEET_BATCH_STATUSES.includes(status) ? status : 'active';
  const docPath = `fleet_batches/${safeId}`;
  try {
    await updateDoc(doc(db, 'fleet_batches', safeId), {
      status: safeStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteFleetBatch(batchId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(batchId, 'batch');
  const docPath = `fleet_batches/${safeId}`;
  try {
    await deleteDoc(doc(db, 'fleet_batches', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

function mapFleetDeviceDoc(
  id: string,
  data: Record<string, unknown>
): FleetDeviceInventoryRecord {
  return {
    id: String(data.id || id),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    batchId: String(data.batchId || ''),
    batchCode: String(data.batchCode || ''),
    serialNumber: String(data.serialNumber || ''),
    imei: String(data.imei || ''),
    deviceModel: String(data.deviceModel || ''),
    manufacturer: String(data.manufacturer || ''),
    oemProfileId: String(data.oemProfileId || ''),
    androidVersion: String(data.androidVersion || ''),
    stagingMethod: VALID_FLEET_STAGING_METHODS.includes(data.stagingMethod as FleetStagingMethod)
      ? (data.stagingMethod as FleetStagingMethod)
      : 'webusb_adb',
    status: VALID_FLEET_DEVICE_STATUSES.includes(data.status as FleetDeviceStatus)
      ? (data.status as FleetDeviceStatus)
      : 'staged',
    technician: String(data.technician || ''),
    receiptId: String(data.receiptId || ''),
    receiptSha256: String(data.receiptSha256 || ''),
    notes: String(data.notes || ''),
    stagedAtIso: String(data.stagedAtIso || ''),
    sharedWithEmails: sanitizeEmailList(data.sharedWithEmails, 25),
  };
}

export function subscribeFleetDevices(
  uid: string,
  onDevices: (devices: FleetDeviceInventoryRecord[]) => void,
  userEmail?: string | null,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'fleet_devices';
  const ownedMap = new Map<string, FleetDeviceInventoryRecord>();
  const sharedMap = new Map<string, FleetDeviceInventoryRecord>();

  const emitMerged = () => {
    const merged = new Map<string, FleetDeviceInventoryRecord>(sharedMap);
    for (const [k, v] of ownedMap.entries()) {
      merged.set(k, v);
    }
    const next = Array.from(merged.values());
    next.sort((a, b) => (b.stagedAtIso || '').localeCompare(a.stagedAtIso || ''));
    onDevices(next);
  };

  const qOwned = query(collection(db, colPath), where('ownerUid', '==', uid));
  const unsubOwned = onSnapshot(
    qOwned,
    (snapshot) => {
      ownedMap.clear();
      for (const d of snapshot.docs) {
        ownedMap.set(d.id, mapFleetDeviceDoc(d.id, d.data() as Record<string, unknown>));
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );

  const safeEmail = sanitizeEmailKey(userEmail);
  let unsubShared: Unsubscribe | null = null;
  if (safeEmail) {
    const qShared = query(
      collection(db, colPath),
      where('sharedWithEmails', 'array-contains', safeEmail)
    );
    unsubShared = onSnapshot(
      qShared,
      (snapshot) => {
        sharedMap.clear();
        for (const d of snapshot.docs) {
          sharedMap.set(d.id, mapFleetDeviceDoc(d.id, d.data() as Record<string, unknown>));
        }
        emitMerged();
      },
      () => {
        // Ignore shared-query rejection if user has no shared records yet
      }
    );
  }

  return () => {
    unsubOwned();
    if (unsubShared) unsubShared();
  };
}

export async function saveFleetDevice(
  uid: string,
  device: FleetDeviceInventoryRecord
): Promise<string | null> {
  const sanitized = sanitizeFleetDevicePayload(uid, device);
  if (!sanitized) return null;

  const docPath = `fleet_devices/${sanitized.id}`;
  const docRef = doc(db, 'fleet_devices', sanitized.id);

  try {
    await setDoc(docRef, {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
  return sanitized.id;
}

export async function updateFleetDeviceStatusAndReceipt(
  deviceId: string,
  patch: {
    status: FleetDeviceStatus;
    notes?: string;
    receiptId?: string;
    receiptSha256?: string;
  }
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(deviceId, 'dev');
  const safeStatus = VALID_FLEET_DEVICE_STATUSES.includes(patch.status)
    ? patch.status
    : 'staged';
  const docPath = `fleet_devices/${safeId}`;
  const updateBody: Record<string, unknown> = {
    status: safeStatus,
    notes: clampOptionalString(patch.notes ?? '', 400),
    updatedAt: serverTimestamp(),
  };
  if (patch.receiptId !== undefined || patch.receiptSha256 !== undefined) {
    updateBody.receiptId = clampOptionalString(patch.receiptId ?? '', 80);
    updateBody.receiptSha256 = sanitizeOptionalSha256(patch.receiptSha256 ?? '');
  }
  try {
    await updateDoc(doc(db, 'fleet_devices', safeId), updateBody);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteFleetDevice(deviceId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(deviceId, 'dev');
  const docPath = `fleet_devices/${safeId}`;
  try {
    await deleteDoc(doc(db, 'fleet_devices', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

function escapeCsvCellSafe(raw: unknown): string {
  let str = String(raw ?? '').replace(/\r?\n/g, ' ');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab)
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildFleetInventoryCsv(devices: FleetDeviceInventoryRecord[]): string {
  const headers = [
    'Batch Code',
    'Serial Number',
    'IMEI',
    'Device Model',
    'Manufacturer',
    'OEM Profile',
    'Android Version',
    'Staging Method',
    'Status',
    'Technician',
    'Signed Receipt ID',
    'Receipt SHA-256',
    'Notes',
    'Staged At (UTC)',
  ];
  const rows = devices.map((d) =>
    [
      d.batchCode || 'UNBATCHED',
      d.serialNumber,
      d.imei,
      d.deviceModel,
      d.manufacturer,
      d.oemProfileId,
      d.androidVersion,
      d.stagingMethod,
      d.status,
      d.technician,
      d.receiptId,
      d.receiptSha256,
      d.notes,
      d.stagedAtIso,
    ]
      .map(escapeCsvCellSafe)
      .join(',')
  );
  return [headers.map(escapeCsvCellSafe).join(','), ...rows].join('\r\n');
}

// ============================================================================
// 9. Cloud-Persisted Enterprise UEM Blueprints (SOTI · Intune · WS1 · Esper)
// ============================================================================

export type UemBlueprintStatus = 'draft' | 'published' | 'archived';
export type UemOemConfigVendor = 'zebra' | 'samsung_ksp' | 'honeywell' | 'datalogic';

const VALID_UEM_BLUEPRINT_STATUSES: UemBlueprintStatus[] = ['draft', 'published', 'archived'];
const VALID_UEM_OEM_VENDORS: UemOemConfigVendor[] = [
  'zebra',
  'samsung_ksp',
  'honeywell',
  'datalogic',
];

export interface UemBlueprintCloudRecord {
  id: string;
  ownerUid: string;
  name: string;
  fleetGroup: string;
  oemConfigVendor: UemOemConfigVendor;
  status: UemBlueprintStatus;
  version: number;
  blueprint: Record<string, unknown>;
  freestyleSteps: Array<Record<string, unknown>>;
  canaryStages: Array<Record<string, unknown>>;
  updatedBy: string;
  sharedWithEmails?: string[];
  updatedAtIso?: string;
}

export function sanitizeUemBlueprintPayload(
  uid: string,
  input: Omit<UemBlueprintCloudRecord, 'ownerUid' | 'updatedAtIso'>
): Omit<UemBlueprintCloudRecord, 'updatedAtIso'> | null {
  const safeOwnerUid = sanitizeFirestoreDocId(uid, '');
  if (!safeOwnerUid) return null;

  const name = String(input.name || '').trim().slice(0, 100);
  const fleetGroup = String(input.fleetGroup || '').trim().slice(0, 100);
  if (!name || !fleetGroup) return null;

  const safeVendor = VALID_UEM_OEM_VENDORS.includes(input.oemConfigVendor)
    ? input.oemConfigVendor
    : 'zebra';
  const safeStatus = VALID_UEM_BLUEPRINT_STATUSES.includes(input.status)
    ? input.status
    : 'draft';
  const safeVersion = Math.max(1, Math.min(1000, Math.round(Number(input.version) || 1)));

  const rawBp =
    input.blueprint && typeof input.blueprint === 'object' && !Array.isArray(input.blueprint)
      ? input.blueprint
      : {};
  const boundedBp: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawBp).slice(0, 50)) {
    boundedBp[String(k).slice(0, 64)] = v;
  }

  const freestyleSteps = Array.isArray(input.freestyleSteps)
    ? input.freestyleSteps
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && !Array.isArray(s)))
        .slice(0, 30)
    : [];

  const canaryStages = Array.isArray(input.canaryStages)
    ? input.canaryStages
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && !Array.isArray(s)))
        .slice(0, 10)
    : [];

  const safeShared = sanitizeEmailList(input.sharedWithEmails, 25);

  return {
    id: sanitizeFirestoreDocId(input.id, 'uembp'),
    ownerUid: safeOwnerUid,
    name,
    fleetGroup,
    oemConfigVendor: safeVendor,
    status: safeStatus,
    version: safeVersion,
    blueprint: boundedBp,
    freestyleSteps,
    canaryStages,
    updatedBy: clampString(input.updatedBy, 'Fleet Engineer', 100),
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
  };
}

function mapUemBlueprintDoc(
  id: string,
  fallbackUid: string,
  data: Record<string, unknown>
): UemBlueprintCloudRecord {
  const updatedAtObj = data.updatedAt as { toDate?: () => Date } | undefined;
  const ts =
    updatedAtObj && typeof updatedAtObj.toDate === 'function'
      ? updatedAtObj.toDate().toISOString()
      : '';
  return {
    id: String(data.id || id),
    ownerUid: String(data.ownerUid || fallbackUid),
    name: String(data.name || ''),
    fleetGroup: String(data.fleetGroup || ''),
    oemConfigVendor: VALID_UEM_OEM_VENDORS.includes(data.oemConfigVendor as UemOemConfigVendor)
      ? (data.oemConfigVendor as UemOemConfigVendor)
      : 'zebra',
    status: VALID_UEM_BLUEPRINT_STATUSES.includes(data.status as UemBlueprintStatus)
      ? (data.status as UemBlueprintStatus)
      : 'draft',
    version: Number(data.version) || 1,
    blueprint:
      data.blueprint && typeof data.blueprint === 'object'
        ? (data.blueprint as Record<string, unknown>)
        : {},
    freestyleSteps: Array.isArray(data.freestyleSteps)
      ? (data.freestyleSteps as Array<Record<string, unknown>>)
      : [],
    canaryStages: Array.isArray(data.canaryStages)
      ? (data.canaryStages as Array<Record<string, unknown>>)
      : [],
    updatedBy: String(data.updatedBy || ''),
    sharedWithEmails: sanitizeEmailList(data.sharedWithEmails, 25),
    updatedAtIso: ts,
  };
}

export function subscribeUemBlueprints(
  uid: string,
  onBlueprints: (records: UemBlueprintCloudRecord[]) => void,
  userEmail?: string | null,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'uem_blueprints';
  const ownedMap = new Map<string, UemBlueprintCloudRecord>();
  const sharedMap = new Map<string, UemBlueprintCloudRecord>();

  const emitMerged = () => {
    const merged = new Map<string, UemBlueprintCloudRecord>(sharedMap);
    for (const [k, v] of ownedMap.entries()) {
      merged.set(k, v);
    }
    const next = Array.from(merged.values());
    next.sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));
    onBlueprints(next);
  };

  const qOwned = query(collection(db, colPath), where('ownerUid', '==', uid));
  const unsubOwned = onSnapshot(
    qOwned,
    (snapshot) => {
      ownedMap.clear();
      for (const d of snapshot.docs) {
        ownedMap.set(d.id, mapUemBlueprintDoc(d.id, uid, d.data() as Record<string, unknown>));
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );

  const safeEmail = sanitizeEmailKey(userEmail);
  let unsubShared: Unsubscribe | null = null;
  if (safeEmail) {
    const qShared = query(
      collection(db, colPath),
      where('sharedWithEmails', 'array-contains', safeEmail)
    );
    unsubShared = onSnapshot(
      qShared,
      (snapshot) => {
        sharedMap.clear();
        for (const d of snapshot.docs) {
          sharedMap.set(d.id, mapUemBlueprintDoc(d.id, uid, d.data() as Record<string, unknown>));
        }
        emitMerged();
      },
      () => {
        // Ignore shared-query rejection if user has no shared records yet
      }
    );
  }

  return () => {
    unsubOwned();
    if (unsubShared) unsubShared();
  };
}

export async function createUemBlueprint(
  uid: string,
  input: Omit<UemBlueprintCloudRecord, 'ownerUid' | 'updatedAtIso' | 'version'>
): Promise<string | null> {
  const sanitized = sanitizeUemBlueprintPayload(uid, { ...input, version: 1 });
  if (!sanitized) return null;

  const docPath = `uem_blueprints/${sanitized.id}`;
  try {
    await setDoc(doc(db, 'uem_blueprints', sanitized.id), {
      ...sanitized,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
  return sanitized.id;
}

export async function updateUemBlueprint(
  uid: string,
  input: Omit<UemBlueprintCloudRecord, 'ownerUid' | 'updatedAtIso'>
): Promise<void> {
  const sanitized = sanitizeUemBlueprintPayload(uid, input);
  if (!sanitized) return;

  const docPath = `uem_blueprints/${sanitized.id}`;
  try {
    await updateDoc(doc(db, 'uem_blueprints', sanitized.id), {
      name: sanitized.name,
      fleetGroup: sanitized.fleetGroup,
      oemConfigVendor: sanitized.oemConfigVendor,
      status: sanitized.status,
      version: sanitized.version,
      blueprint: sanitized.blueprint,
      freestyleSteps: sanitized.freestyleSteps,
      canaryStages: sanitized.canaryStages,
      updatedBy: sanitized.updatedBy,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function updateUemBlueprintStatus(
  blueprintId: string,
  status: UemBlueprintStatus,
  updatedBy: string
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(blueprintId, 'uembp');
  const safeStatus = VALID_UEM_BLUEPRINT_STATUSES.includes(status) ? status : 'draft';
  const docPath = `uem_blueprints/${safeId}`;
  try {
    await updateDoc(doc(db, 'uem_blueprints', safeId), {
      status: safeStatus,
      updatedBy: clampString(updatedBy, 'Fleet Engineer', 100),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteUemBlueprint(blueprintId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(blueprintId, 'uembp');
  const docPath = `uem_blueprints/${safeId}`;
  try {
    await deleteDoc(doc(db, 'uem_blueprints', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 10. Enterprise Team RBAC, Delegated Admins & Organization Governance Policy
// ============================================================================

export type TeamMemberRole = 'admin' | 'fleet_engineer' | 'bench_tech' | 'auditor';
export type TeamMemberStatus = 'active' | 'revoked';

const VALID_TEAM_ROLES: TeamMemberRole[] = ['admin', 'fleet_engineer', 'bench_tech', 'auditor'];
const VALID_DEFAULT_NEW_MEMBER_ROLES: Array<'fleet_engineer' | 'bench_tech' | 'auditor'> = [
  'fleet_engineer',
  'bench_tech',
  'auditor',
];
const VALID_TEAM_STATUSES: TeamMemberStatus[] = ['active', 'revoked'];

export interface TeamMemberRecord {
  email: string;
  displayName: string;
  role: TeamMemberRole;
  status: TeamMemberStatus;
  workspaceId: string;
  addedBy: string;
  adminReaders: string[];
  updatedAtIso?: string;
}

export interface OrgGovernanceRecord {
  id: 'governance';
  organizationName: string;
  allowedDomains: string[];
  enforceImmutableReceipts: boolean;
  sharedWorkspaceEnabled: boolean;
  defaultNewMemberRole: 'fleet_engineer' | 'bench_tech' | 'auditor';
  updatedBy: string;
  updatedAtIso?: string;
}

export const DEFAULT_ORG_GOVERNANCE: OrgGovernanceRecord = {
  id: 'governance',
  organizationName: 'PowerStage Enterprise Bench',
  allowedDomains: [],
  enforceImmutableReceipts: false,
  sharedWorkspaceEnabled: true,
  defaultNewMemberRole: 'bench_tech',
  updatedBy: BOOTSTRAP_ADMIN_EMAIL,
};

export function sanitizeTeamMemberPayload(
  input: Omit<TeamMemberRecord, 'updatedAtIso'>
): Omit<TeamMemberRecord, 'updatedAtIso'> | null {
  const safeEmail = sanitizeEmailKey(input.email);
  if (!safeEmail) return null;

  const safeRole: TeamMemberRole = VALID_TEAM_ROLES.includes(input.role)
    ? input.role
    : 'bench_tech';
  const safeStatus: TeamMemberStatus = VALID_TEAM_STATUSES.includes(input.status)
    ? input.status
    : 'active';
  const safeWorkspaceId = sanitizeFirestoreDocId(input.workspaceId || 'primary_bench', 'ws').slice(
    0,
    64
  );

  const safeAdminReaders = sanitizeEmailList(
    [BOOTSTRAP_ADMIN_EMAIL, ...(Array.isArray(input.adminReaders) ? input.adminReaders : [])],
    15
  );

  return {
    email: safeEmail,
    displayName: clampString(input.displayName, safeEmail.split('@')[0] || 'Operator', 100),
    role: safeRole,
    status: safeStatus,
    workspaceId: safeWorkspaceId,
    addedBy: clampString(input.addedBy, BOOTSTRAP_ADMIN_EMAIL, 160),
    adminReaders: safeAdminReaders,
  };
}

export function sanitizeOrgGovernancePayload(
  input: Omit<OrgGovernanceRecord, 'id' | 'updatedAtIso'>
): Omit<OrgGovernanceRecord, 'updatedAtIso'> {
  const safeDefaultRole = VALID_DEFAULT_NEW_MEMBER_ROLES.includes(input.defaultNewMemberRole)
    ? input.defaultNewMemberRole
    : 'bench_tech';

  return {
    id: 'governance',
    organizationName: clampString(input.organizationName, 'PowerStage Enterprise Bench', 100),
    allowedDomains: sanitizeDomainList(input.allowedDomains, 10),
    enforceImmutableReceipts: Boolean(input.enforceImmutableReceipts),
    sharedWorkspaceEnabled: Boolean(input.sharedWorkspaceEnabled),
    defaultNewMemberRole: safeDefaultRole,
    updatedBy: clampString(input.updatedBy, BOOTSTRAP_ADMIN_EMAIL, 160),
  };
}

function mapTeamMemberDoc(id: string, data: Record<string, unknown>): TeamMemberRecord {
  const updatedAtObj = data.updatedAt as { toDate?: () => Date } | undefined;
  const ts =
    updatedAtObj && typeof updatedAtObj.toDate === 'function'
      ? updatedAtObj.toDate().toISOString()
      : '';
  return {
    email: String(data.email || id).toLowerCase(),
    displayName: String(data.displayName || ''),
    role: VALID_TEAM_ROLES.includes(data.role as TeamMemberRole)
      ? (data.role as TeamMemberRole)
      : 'bench_tech',
    status: VALID_TEAM_STATUSES.includes(data.status as TeamMemberStatus)
      ? (data.status as TeamMemberStatus)
      : 'active',
    workspaceId: String(data.workspaceId || 'primary_bench'),
    addedBy: String(data.addedBy || ''),
    adminReaders: sanitizeEmailList(data.adminReaders, 15),
    updatedAtIso: ts,
  };
}

export function subscribeMyTeamMembership(
  userEmail: string,
  onMembership: (member: TeamMemberRecord | null) => void
): Unsubscribe {
  const safeEmail = sanitizeEmailKey(userEmail);
  if (!safeEmail) {
    onMembership(null);
    return () => {};
  }
  const docRef = doc(db, 'team_members', safeEmail);
  return onSnapshot(
    docRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onMembership(null);
        return;
      }
      onMembership(mapTeamMemberDoc(snapshot.id, snapshot.data() as Record<string, unknown>));
    },
    () => {
      onMembership(null);
    }
  );
}

export function subscribeTeamMembers(
  userEmail: string,
  isBootstrapAdmin: boolean,
  onMembers: (members: TeamMemberRecord[]) => void
): Unsubscribe {
  const safeEmail = sanitizeEmailKey(userEmail);
  if (!safeEmail) {
    onMembers([]);
    return () => {};
  }
  const colRef = collection(db, 'team_members');
  const q = isBootstrapAdmin
    ? query(colRef)
    : query(colRef, where('adminReaders', 'array-contains', safeEmail));

  return onSnapshot(
    q,
    (snapshot) => {
      const next = snapshot.docs.map((d) =>
        mapTeamMemberDoc(d.id, d.data() as Record<string, unknown>)
      );
      next.sort((a, b) => a.email.localeCompare(b.email));
      onMembers(next);
    },
    () => {
      onMembers([]);
    }
  );
}

export async function upsertTeamMember(
  input: Omit<TeamMemberRecord, 'updatedAtIso'>
): Promise<string | null> {
  const sanitized = sanitizeTeamMemberPayload(input);
  if (!sanitized) return null;

  const docPath = `team_members/${sanitized.email}`;
  const docRef = doc(db, 'team_members', sanitized.email);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        displayName: sanitized.displayName,
        role: sanitized.role,
        status: sanitized.status,
        workspaceId: sanitized.workspaceId,
        addedBy: sanitized.addedBy,
        adminReaders: sanitized.adminReaders,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
  return sanitized.email;
}

export async function deleteTeamMember(email: string): Promise<void> {
  const safeEmail = sanitizeEmailKey(email);
  if (!safeEmail) return;
  const docPath = `team_members/${safeEmail}`;
  try {
    await deleteDoc(doc(db, 'team_members', safeEmail));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

export function subscribeOrgGovernance(
  onConfig: (config: OrgGovernanceRecord) => void
): Unsubscribe {
  const docRef = doc(db, 'org_settings', 'governance');
  return onSnapshot(
    docRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onConfig(DEFAULT_ORG_GOVERNANCE);
        return;
      }
      const data = snapshot.data() as Record<string, unknown>;
      const updatedAtObj = data.updatedAt as { toDate?: () => Date } | undefined;
      const ts =
        updatedAtObj && typeof updatedAtObj.toDate === 'function'
          ? updatedAtObj.toDate().toISOString()
          : '';
      onConfig({
        id: 'governance',
        organizationName: String(data.organizationName || DEFAULT_ORG_GOVERNANCE.organizationName),
        allowedDomains: sanitizeDomainList(data.allowedDomains, 10),
        enforceImmutableReceipts: Boolean(data.enforceImmutableReceipts),
        sharedWorkspaceEnabled:
          typeof data.sharedWorkspaceEnabled === 'boolean'
            ? data.sharedWorkspaceEnabled
            : true,
        defaultNewMemberRole: VALID_DEFAULT_NEW_MEMBER_ROLES.includes(
          data.defaultNewMemberRole as 'fleet_engineer' | 'bench_tech' | 'auditor'
        )
          ? (data.defaultNewMemberRole as 'fleet_engineer' | 'bench_tech' | 'auditor')
          : 'bench_tech',
        updatedBy: String(data.updatedBy || BOOTSTRAP_ADMIN_EMAIL),
        updatedAtIso: ts,
      });
    },
    () => {
      onConfig(DEFAULT_ORG_GOVERNANCE);
    }
  );
}

export async function saveOrgGovernance(
  input: Omit<OrgGovernanceRecord, 'id' | 'updatedAtIso'>
): Promise<void> {
  const sanitized = sanitizeOrgGovernancePayload(input);
  const docPath = 'org_settings/governance';
  const docRef = doc(db, 'org_settings', 'governance');

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        organizationName: sanitized.organizationName,
        allowedDomains: sanitized.allowedDomains,
        enforceImmutableReceipts: sanitized.enforceImmutableReceipts,
        sharedWorkspaceEnabled: sanitized.sharedWorkspaceEnabled,
        defaultNewMemberRole: sanitized.defaultNewMemberRole,
        updatedBy: sanitized.updatedBy,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

export async function shareOwnedRecordsWithTeam(
  uid: string,
  teamEmails: string[],
  updatedBy: string
): Promise<{
  updatedBatches: number;
  updatedDevices: number;
  updatedBlueprints: number;
  skipped: number;
}> {
  const safeEmails = sanitizeEmailList(teamEmails, 25);
  const safeUpdatedBy = clampString(updatedBy, 'Admin', 100);
  let updatedBatches = 0;
  let updatedDevices = 0;
  let updatedBlueprints = 0;
  let skipped = 0;

  const [batchSnap, deviceSnap, bpSnap] = await Promise.all([
    getDocs(query(collection(db, 'fleet_batches'), where('ownerUid', '==', uid))),
    getDocs(query(collection(db, 'fleet_devices'), where('ownerUid', '==', uid))),
    getDocs(query(collection(db, 'uem_blueprints'), where('ownerUid', '==', uid))),
  ]);

  for (const d of batchSnap.docs) {
    try {
      await updateDoc(d.ref, {
        sharedWithEmails: safeEmails,
        updatedAt: serverTimestamp(),
      });
      updatedBatches += 1;
    } catch {
      skipped += 1;
    }
  }

  for (const d of deviceSnap.docs) {
    try {
      await updateDoc(d.ref, {
        sharedWithEmails: safeEmails,
        updatedAt: serverTimestamp(),
      });
      updatedDevices += 1;
    } catch {
      skipped += 1;
    }
  }

  for (const d of bpSnap.docs) {
    try {
      await updateDoc(d.ref, {
        sharedWithEmails: safeEmails,
        updatedBy: safeUpdatedBy,
        updatedAt: serverTimestamp(),
      });
      updatedBlueprints += 1;
    } catch {
      skipped += 1;
    }
  }

  return { updatedBatches, updatedDevices, updatedBlueprints, skipped };
}

// ============================================================================
// 11. Google Android Management API Enterprises & Reusable Policy Templates
// ============================================================================

export interface SyncedAmapiPolicyTemplate {
  policyId: string;
  label: string;
  mode: string;
  policyJson: Record<string, unknown>;
  updatedAtIso: string;
}

export interface AmapiEnterpriseRecord {
  id: string;
  ownerUid?: string;
  enterpriseName: string;
  displayName: string;
  projectId: string;
  primaryPolicyId: string;
  policies: SyncedAmapiPolicyTemplate[];
  customDpcTag: string;
  customDpcPackage: string;
  sharedWithEmails?: string[];
}

const AMAPI_ENTERPRISE_REGEX = /^enterprises\/[a-zA-Z0-9_\-]{3,80}$/;

function sanitizePlainObjectMap(raw: unknown, maxKeys = 20): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, maxKeys)) {
    const cleanKey = clampString(k, '', 80);
    if (!cleanKey || v === undefined) continue;
    out[cleanKey] = v;
  }
  return out;
}

export function sanitizeAmapiEnterprisePayload(
  uid: string,
  record: AmapiEnterpriseRecord
) {
  const cleanEnterprise = clampString(record.enterpriseName, '', 96);
  if (!AMAPI_ENTERPRISE_REGEX.test(cleanEnterprise)) {
    return null;
  }
  const safeId = sanitizeFirestoreDocId(
    record.id || cleanEnterprise.replace('enterprises/', 'amapi_'),
    'amapi'
  );
  const safeShared = sanitizeEmailList(record.sharedWithEmails, 25);

  const safePolicies: SyncedAmapiPolicyTemplate[] = (
    Array.isArray(record.policies) ? record.policies : []
  )
    .slice(0, 25)
    .map((p) => ({
      policyId: clampString(p?.policyId, 'default', 80),
      label: clampString(p?.label, 'Standard Managed Policy', 120),
      mode: clampString(p?.mode, 'FULLY_MANAGED', 40),
      policyJson: sanitizePlainObjectMap(p?.policyJson, 30),
      updatedAtIso: clampString(p?.updatedAtIso, new Date().toISOString(), 64),
    }));

  return {
    id: safeId,
    ownerUid: uid,
    enterpriseName: cleanEnterprise,
    displayName: clampString(record.displayName, cleanEnterprise, 120),
    projectId: clampString(record.projectId, 'powerstage-emm', 128),
    primaryPolicyId: clampString(record.primaryPolicyId, 'default', 80),
    policies: safePolicies,
    customDpcTag: clampOptionalString(record.customDpcTag, 40),
    customDpcPackage: clampOptionalString(record.customDpcPackage, 140),
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
  };
}

function mapAmapiEnterpriseDoc(id: string, data: Record<string, unknown>): AmapiEnterpriseRecord {
  const rawPolicies = Array.isArray(data.policies) ? data.policies : [];
  return {
    id: String(data.id || id),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    enterpriseName: String(data.enterpriseName || ''),
    displayName: String(data.displayName || data.enterpriseName || ''),
    projectId: String(data.projectId || ''),
    primaryPolicyId: String(data.primaryPolicyId || 'default'),
    policies: rawPolicies.slice(0, 25).map((p: any) => ({
      policyId: String(p?.policyId || 'default'),
      label: String(p?.label || p?.policyId || 'Policy'),
      mode: String(p?.mode || 'FULLY_MANAGED'),
      policyJson: (p?.policyJson && typeof p.policyJson === 'object' ? p.policyJson : {}) as Record<string, unknown>,
      updatedAtIso: String(p?.updatedAtIso || ''),
    })),
    customDpcTag: String(data.customDpcTag || ''),
    customDpcPackage: String(data.customDpcPackage || ''),
    sharedWithEmails: sanitizeEmailList(data.sharedWithEmails, 25),
  };
}

export function subscribeAmapiEnterprises(
  uid: string,
  onEnterprises: (enterprises: AmapiEnterpriseRecord[]) => void,
  userEmail?: string | null,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'amapi_enterprises';
  const ownedMap = new Map<string, AmapiEnterpriseRecord>();
  const sharedMap = new Map<string, AmapiEnterpriseRecord>();

  const emitMerged = () => {
    const merged = new Map<string, AmapiEnterpriseRecord>(sharedMap);
    for (const [k, v] of ownedMap.entries()) {
      merged.set(k, v);
    }
    const next = Array.from(merged.values());
    next.sort((a, b) => a.displayName.localeCompare(b.displayName));
    onEnterprises(next);
  };

  const qOwned = query(collection(db, colPath), where('ownerUid', '==', uid));
  const unsubOwned = onSnapshot(
    qOwned,
    (snapshot) => {
      ownedMap.clear();
      for (const d of snapshot.docs) {
        ownedMap.set(d.id, mapAmapiEnterpriseDoc(d.id, d.data() as Record<string, unknown>));
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );

  const safeEmail = sanitizeEmailKey(userEmail);
  let unsubShared: Unsubscribe | null = null;
  if (safeEmail) {
    const qShared = query(
      collection(db, colPath),
      where('sharedWithEmails', 'array-contains', safeEmail)
    );
    unsubShared = onSnapshot(
      qShared,
      (snapshot) => {
        sharedMap.clear();
        for (const d of snapshot.docs) {
          sharedMap.set(d.id, mapAmapiEnterpriseDoc(d.id, d.data() as Record<string, unknown>));
        }
        emitMerged();
      },
      () => {
        // Ignore shared-query rejection if user has no shared records yet
      }
    );
  }

  return () => {
    unsubOwned();
    if (unsubShared) unsubShared();
  };
}

export async function saveAmapiEnterprise(
  uid: string,
  record: AmapiEnterpriseRecord
): Promise<string | null> {
  const sanitized = sanitizeAmapiEnterprisePayload(uid, record);
  if (!sanitized) return null;

  const docPath = `amapi_enterprises/${sanitized.id}`;
  const docRef = doc(db, 'amapi_enterprises', sanitized.id);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        displayName: sanitized.displayName,
        primaryPolicyId: sanitized.primaryPolicyId,
        policies: sanitized.policies,
        customDpcTag: sanitized.customDpcTag,
        customDpcPackage: sanitized.customDpcPackage,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
  return sanitized.id;
}

export async function deleteAmapiEnterprise(enterpriseDocId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(enterpriseDocId, 'amapi');
  const docPath = `amapi_enterprises/${safeId}`;
  try {
    await deleteDoc(doc(db, 'amapi_enterprises', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 12. Cloud-Persisted MDM Activation Codes & Live afw#setup Enrollment Ledgers
// ============================================================================

export type SyncedMdmActivationPlatform =
  | 'intune'
  | 'android_amapi'
  | 'soti'
  | 'workspace_one'
  | 'esper'
  | 'samsung_kme'
  | 'apple_abm_mdm'
  | 'custom_dpc';

export type SyncedMdmActivationStatus = 'active' | 'deployed' | 'expired' | 'revoked';

export interface SyncedMdmDeploymentLog {
  id: string;
  deployedAtIso: string;
  channel: string;
  target: string;
  ok: boolean;
  summary: string;
}

export interface SyncedMdmActivationCodeDoc {
  id: string;
  ownerUid?: string;
  activationCode: string;
  afwCode: string;
  platform: SyncedMdmActivationPlatform;
  label: string;
  siteOrFleet: string;
  enterpriseName: string;
  policyName: string;
  dpcPackage: string;
  dpcComponent: string;
  downloadUrl: string;
  signatureChecksum: string;
  enrollmentServerUrl: string;
  groupId: string;
  wifiSsid: string;
  targetSerialOrImei: string;
  maxUses: number;
  usedCount: number;
  status: SyncedMdmActivationStatus;
  createdAtIso: string;
  expiresAtIso: string;
  createdBy: string;
  signatureHex: string;
  customPresettings: Record<string, unknown>;
  carrierPreset?: Record<string, unknown>;
  deployments: SyncedMdmDeploymentLog[];
  sharedWithEmails?: string[];
}

const VALID_MDM_PLATFORMS: SyncedMdmActivationPlatform[] = [
  'intune',
  'android_amapi',
  'soti',
  'workspace_one',
  'esper',
  'samsung_kme',
  'apple_abm_mdm',
  'custom_dpc',
];

const VALID_MDM_STATUSES: SyncedMdmActivationStatus[] = ['active', 'deployed', 'expired', 'revoked'];

export function sanitizeMdmActivationCodePayload(
  uid: string,
  code: SyncedMdmActivationCodeDoc
) {
  const safeCode = clampString(code.activationCode, '', 160);
  if (!safeCode) return null;

  const safeId = sanitizeFirestoreDocId(code.id, 'mdmact');
  const safePlatform = VALID_MDM_PLATFORMS.includes(code.platform) ? code.platform : 'intune';
  const safeStatus = VALID_MDM_STATUSES.includes(code.status) ? code.status : 'active';
  const safeMaxUses = Math.max(1, Math.min(10000, Math.round(Number(code.maxUses) || 1)));
  const safeUsedCount = Math.max(0, Math.min(10000, Math.round(Number(code.usedCount) || 0)));
  const safeShared = sanitizeEmailList(code.sharedWithEmails, 25);
  const safeCustomPresettings = sanitizePlainObjectMap(code.customPresettings, 15);
  const hasCarrier = code.carrierPreset && typeof code.carrierPreset === 'object' && Object.keys(code.carrierPreset).length > 0;
  const safeCarrierPreset = hasCarrier ? sanitizePlainObjectMap(code.carrierPreset, 15) : undefined;

  const safeDeployments: SyncedMdmDeploymentLog[] = (
    Array.isArray(code.deployments) ? code.deployments : []
  )
    .slice(0, 40)
    .map((d) => ({
      id: clampString(d?.id, `dep_${Date.now()}`, 64),
      deployedAtIso: clampString(d?.deployedAtIso, new Date().toISOString(), 64),
      channel: clampString(d?.channel, 'qr_nfc_bench', 64),
      target: clampOptionalString(d?.target, 120),
      ok: Boolean(d?.ok ?? true),
      summary: clampOptionalString(d?.summary, 240),
    }));

  return {
    id: safeId,
    ownerUid: uid,
    activationCode: safeCode,
    afwCode: clampString(code.afwCode, 'afw#setup', 64),
    platform: safePlatform,
    label: clampString(code.label, 'Fleet Activation', 120),
    siteOrFleet: clampString(code.siteOrFleet, 'Primary Depot', 100),
    enterpriseName: clampOptionalString(code.enterpriseName, 96),
    policyName: clampOptionalString(code.policyName, 160),
    dpcPackage: clampOptionalString(code.dpcPackage, 140),
    dpcComponent: clampOptionalString(code.dpcComponent, 200),
    downloadUrl: clampOptionalString(code.downloadUrl, 320),
    signatureChecksum: clampOptionalString(code.signatureChecksum, 128),
    enrollmentServerUrl: clampOptionalString(code.enrollmentServerUrl, 320),
    groupId: clampOptionalString(code.groupId, 80),
    wifiSsid: clampOptionalString(code.wifiSsid, 64),
    targetSerialOrImei: clampOptionalString(code.targetSerialOrImei, 80),
    maxUses: safeMaxUses,
    usedCount: safeUsedCount,
    status: safeStatus,
    createdAtIso: clampString(code.createdAtIso, new Date().toISOString(), 64),
    expiresAtIso: clampString(
      code.expiresAtIso,
      new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
      64
    ),
    createdBy: clampString(code.createdBy, 'Operator', 100),
    signatureHex: clampOptionalString(code.signatureHex, 128),
    customPresettings: safeCustomPresettings,
    ...(safeCarrierPreset ? { carrierPreset: safeCarrierPreset } : {}),
    deployments: safeDeployments,
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
  };
}

function mapMdmActivationCodeDoc(
  id: string,
  data: Record<string, unknown>
): SyncedMdmActivationCodeDoc {
  return {
    id: String(data.id || id),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    activationCode: String(data.activationCode || ''),
    afwCode: String(data.afwCode || 'afw#setup'),
    platform: VALID_MDM_PLATFORMS.includes(data.platform as SyncedMdmActivationPlatform)
      ? (data.platform as SyncedMdmActivationPlatform)
      : 'intune',
    label: String(data.label || ''),
    siteOrFleet: String(data.siteOrFleet || ''),
    enterpriseName: String(data.enterpriseName || ''),
    policyName: String(data.policyName || ''),
    dpcPackage: String(data.dpcPackage || ''),
    dpcComponent: String(data.dpcComponent || ''),
    downloadUrl: String(data.downloadUrl || ''),
    signatureChecksum: String(data.signatureChecksum || ''),
    enrollmentServerUrl: String(data.enrollmentServerUrl || ''),
    groupId: String(data.groupId || ''),
    wifiSsid: String(data.wifiSsid || ''),
    targetSerialOrImei: String(data.targetSerialOrImei || ''),
    maxUses: Number(data.maxUses || 1),
    usedCount: Number(data.usedCount || 0),
    status: VALID_MDM_STATUSES.includes(data.status as SyncedMdmActivationStatus)
      ? (data.status as SyncedMdmActivationStatus)
      : 'active',
    createdAtIso: String(data.createdAtIso || ''),
    expiresAtIso: String(data.expiresAtIso || ''),
    createdBy: String(data.createdBy || ''),
    signatureHex: String(data.signatureHex || ''),
    customPresettings: (data.customPresettings as Record<string, unknown>) || {},
    carrierPreset: data.carrierPreset as Record<string, unknown> | undefined,
    deployments: Array.isArray(data.deployments) ? (data.deployments as SyncedMdmDeploymentLog[]) : [],
    sharedWithEmails: sanitizeEmailList(data.sharedWithEmails, 25),
  };
}

export function subscribeMdmActivationCodes(
  uid: string,
  onCodes: (codes: SyncedMdmActivationCodeDoc[]) => void,
  userEmail?: string | null,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'mdm_activation_codes';
  const ownedMap = new Map<string, SyncedMdmActivationCodeDoc>();
  const sharedMap = new Map<string, SyncedMdmActivationCodeDoc>();

  const emitMerged = () => {
    const merged = new Map<string, SyncedMdmActivationCodeDoc>(sharedMap);
    for (const [k, v] of ownedMap.entries()) {
      merged.set(k, v);
    }
    const next = Array.from(merged.values());
    next.sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
    onCodes(next);
  };

  const qOwned = query(collection(db, colPath), where('ownerUid', '==', uid));
  const unsubOwned = onSnapshot(
    qOwned,
    (snapshot) => {
      ownedMap.clear();
      for (const d of snapshot.docs) {
        ownedMap.set(d.id, mapMdmActivationCodeDoc(d.id, d.data() as Record<string, unknown>));
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );

  const safeEmail = sanitizeEmailKey(userEmail);
  let unsubShared: Unsubscribe | null = null;
  if (safeEmail) {
    const qShared = query(
      collection(db, colPath),
      where('sharedWithEmails', 'array-contains', safeEmail)
    );
    unsubShared = onSnapshot(
      qShared,
      (snapshot) => {
        sharedMap.clear();
        for (const d of snapshot.docs) {
          sharedMap.set(d.id, mapMdmActivationCodeDoc(d.id, d.data() as Record<string, unknown>));
        }
        emitMerged();
      },
      () => {
        // Ignore shared-query rejection if user has no shared records yet
      }
    );
  }

  return () => {
    unsubOwned();
    if (unsubShared) unsubShared();
  };
}

export async function saveMdmActivationCode(
  uid: string,
  code: SyncedMdmActivationCodeDoc
): Promise<string | null> {
  const sanitized = sanitizeMdmActivationCodePayload(uid, code);
  if (!sanitized) return null;

  const docPath = `mdm_activation_codes/${sanitized.id}`;
  const docRef = doc(db, 'mdm_activation_codes', sanitized.id);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        status: sanitized.status,
        usedCount: sanitized.usedCount,
        deployments: sanitized.deployments,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
  return sanitized.id;
}

export async function updateMdmActivationCodeLifecycle(
  codeId: string,
  patch: {
    status: SyncedMdmActivationStatus;
    usedCount: number;
    deployments: SyncedMdmDeploymentLog[];
  }
): Promise<void> {
  const safeId = sanitizeFirestoreDocId(codeId, 'mdmact');
  const safeStatus = VALID_MDM_STATUSES.includes(patch.status) ? patch.status : 'active';
  const safeUsedCount = Math.max(0, Math.min(10000, Math.round(Number(patch.usedCount) || 0)));
  const safeDeployments = (Array.isArray(patch.deployments) ? patch.deployments : [])
    .slice(0, 40)
    .map((d) => ({
      id: clampString(d?.id, `dep_${Date.now()}`, 64),
      deployedAtIso: clampString(d?.deployedAtIso, new Date().toISOString(), 64),
      channel: clampString(d?.channel, 'qr_nfc_bench', 64),
      target: clampOptionalString(d?.target, 120),
      ok: Boolean(d?.ok ?? true),
      summary: clampOptionalString(d?.summary, 240),
    }));

  const docPath = `mdm_activation_codes/${safeId}`;
  try {
    await updateDoc(doc(db, 'mdm_activation_codes', safeId), {
      status: safeStatus,
      usedCount: safeUsedCount,
      deployments: safeDeployments,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteMdmActivationCode(codeId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(codeId, 'mdmact');
  const docPath = `mdm_activation_codes/${safeId}`;
  try {
    await deleteDoc(doc(db, 'mdm_activation_codes', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ============================================================================
// 15. Multi-Step Staging Playbooks (staging_playbooks)
// ============================================================================

export type StagingPlaybookPlane =
  | 'adb'
  | 'fastboot'
  | 'ios'
  | 'serial'
  | 'host'
  | 'hotspot'
  | 'switchboard'
  | 'app';

export type StagingPlaybookPlatform = 'android' | 'ios' | 'any';
export type StagingPlaybookCategory =
  | 'warehouse_staging'
  | 'it_mdm'
  | 'bench_repair'
  | 'forensic_wipe'
  | 'custom';

export interface StagingPlaybookStep {
  id: string;
  label: string;
  plane: StagingPlaybookPlane;
  command: string;
  stopOnError: boolean;
}

export interface StagingPlaybookRecord {
  id: string;
  ownerUid?: string;
  name: string;
  description: string;
  targetPlatform: StagingPlaybookPlatform;
  category: StagingPlaybookCategory;
  steps: StagingPlaybookStep[];
  sharedWithEmails?: string[];
  createdBy: string;
  updatedAtIso: string;
}

const VALID_PLAYBOOK_PLATFORMS: StagingPlaybookPlatform[] = ['android', 'ios', 'any'];
const VALID_PLAYBOOK_CATEGORIES: StagingPlaybookCategory[] = [
  'warehouse_staging',
  'it_mdm',
  'bench_repair',
  'forensic_wipe',
  'custom',
];
const VALID_PLAYBOOK_PLANES: StagingPlaybookPlane[] = [
  'adb',
  'fastboot',
  'ios',
  'serial',
  'host',
  'hotspot',
  'switchboard',
  'app',
];

export function sanitizeStagingPlaybookPayload(
  uid: string,
  playbook: StagingPlaybookRecord
) {
  const safeName = clampString(playbook.name, '', 100);
  if (!safeName) return null;

  const rawSteps = Array.isArray(playbook.steps) ? playbook.steps : [];
  const safeSteps: StagingPlaybookStep[] = rawSteps
    .filter((st) => st && typeof st.command === 'string' && st.command.trim().length > 0)
    .slice(0, 20)
    .map((st, idx) => ({
      id: clampString(st.id, `step_${idx + 1}`, 64),
      label: clampString(st.label, `Step ${idx + 1}`, 100),
      plane: VALID_PLAYBOOK_PLANES.includes(st.plane) ? st.plane : 'adb',
      command: clampString(st.command, 'echo ok', 500),
      stopOnError: Boolean(st.stopOnError ?? true),
    }));

  if (safeSteps.length === 0) return null;

  const safeId = sanitizeFirestoreDocId(playbook.id, 'pb');
  const safePlatform = VALID_PLAYBOOK_PLATFORMS.includes(playbook.targetPlatform)
    ? playbook.targetPlatform
    : 'android';
  const safeCategory = VALID_PLAYBOOK_CATEGORIES.includes(playbook.category)
    ? playbook.category
    : 'custom';
  const safeShared = sanitizeEmailList(playbook.sharedWithEmails, 25);

  return {
    id: safeId,
    ownerUid: uid,
    name: safeName,
    description: clampOptionalString(playbook.description, 300),
    targetPlatform: safePlatform,
    category: safeCategory,
    steps: safeSteps,
    createdBy: clampString(playbook.createdBy, 'Operator', 100),
    updatedAtIso: clampString(playbook.updatedAtIso, new Date().toISOString(), 64),
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
  };
}

function mapStagingPlaybookDoc(
  id: string,
  data: Record<string, unknown>
): StagingPlaybookRecord {
  const rawSteps = Array.isArray(data.steps) ? (data.steps as Array<Record<string, unknown>>) : [];
  const steps: StagingPlaybookStep[] = rawSteps.slice(0, 20).map((st, idx) => ({
    id: String(st?.id || `step_${idx + 1}`),
    label: String(st?.label || `Step ${idx + 1}`),
    plane: VALID_PLAYBOOK_PLANES.includes(st?.plane as StagingPlaybookPlane)
      ? (st.plane as StagingPlaybookPlane)
      : 'adb',
    command: String(st?.command || ''),
    stopOnError: Boolean(st?.stopOnError ?? true),
  }));

  return {
    id: String(data.id || id),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : undefined,
    name: String(data.name || 'Untitled Playbook'),
    description: String(data.description || ''),
    targetPlatform: VALID_PLAYBOOK_PLATFORMS.includes(data.targetPlatform as StagingPlaybookPlatform)
      ? (data.targetPlatform as StagingPlaybookPlatform)
      : 'android',
    category: VALID_PLAYBOOK_CATEGORIES.includes(data.category as StagingPlaybookCategory)
      ? (data.category as StagingPlaybookCategory)
      : 'custom',
    steps,
    sharedWithEmails: sanitizeEmailList(data.sharedWithEmails, 25),
    createdBy: String(data.createdBy || 'Operator'),
    updatedAtIso: String(data.updatedAtIso || ''),
  };
}

export function subscribeStagingPlaybooks(
  uid: string,
  onPlaybooks: (playbooks: StagingPlaybookRecord[]) => void,
  userEmail?: string | null,
  onError?: (err: Error) => void
): Unsubscribe {
  const colPath = 'staging_playbooks';
  const ownedMap = new Map<string, StagingPlaybookRecord>();
  const sharedMap = new Map<string, StagingPlaybookRecord>();

  const emitMerged = () => {
    const merged = new Map<string, StagingPlaybookRecord>(sharedMap);
    for (const [k, v] of ownedMap.entries()) {
      merged.set(k, v);
    }
    const next = Array.from(merged.values());
    next.sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));
    onPlaybooks(next);
  };

  const qOwned = query(collection(db, colPath), where('ownerUid', '==', uid));
  const unsubOwned = onSnapshot(
    qOwned,
    (snapshot) => {
      ownedMap.clear();
      for (const d of snapshot.docs) {
        ownedMap.set(d.id, mapStagingPlaybookDoc(d.id, d.data() as Record<string, unknown>));
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (err) {
        onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }
  );

  const safeEmail = sanitizeEmailKey(userEmail);
  let unsubShared: Unsubscribe | null = null;
  if (safeEmail) {
    const qShared = query(
      collection(db, colPath),
      where('sharedWithEmails', 'array-contains', safeEmail)
    );
    unsubShared = onSnapshot(
      qShared,
      (snapshot) => {
        sharedMap.clear();
        for (const d of snapshot.docs) {
          sharedMap.set(d.id, mapStagingPlaybookDoc(d.id, d.data() as Record<string, unknown>));
        }
        emitMerged();
      },
      () => {
        // Ignore shared query errors if no shared docs exist yet
      }
    );
  }

  return () => {
    unsubOwned();
    if (unsubShared) unsubShared();
  };
}

export async function saveStagingPlaybook(
  uid: string,
  playbook: StagingPlaybookRecord
): Promise<string | null> {
  const sanitized = sanitizeStagingPlaybookPayload(uid, playbook);
  if (!sanitized) return null;

  const docPath = `staging_playbooks/${sanitized.id}`;
  const docRef = doc(db, 'staging_playbooks', sanitized.id);

  let snap;
  try {
    snap = await getDoc(docRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  } else {
    try {
      await updateDoc(docRef, {
        name: sanitized.name,
        description: sanitized.description,
        targetPlatform: sanitized.targetPlatform,
        category: sanitized.category,
        steps: sanitized.steps,
        updatedAtIso: sanitized.updatedAtIso,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
  return sanitized.id;
}

export async function deleteStagingPlaybook(playbookId: string): Promise<void> {
  const safeId = sanitizeFirestoreDocId(playbookId, 'pb');
  const docPath = `staging_playbooks/${safeId}`;
  try {
    await deleteDoc(doc(db, 'staging_playbooks', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

const LOCAL_PLAYBOOKS_KEY = 'powerstage_local_playbooks_v1';

export function loadLocalStagingPlaybooks(): StagingPlaybookRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_PLAYBOOKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalStagingPlaybooks(playbooks: StagingPlaybookRecord[]): void {
  try {
    localStorage.setItem(LOCAL_PLAYBOOKS_KEY, JSON.stringify(playbooks.slice(0, 50)));
  } catch {
    // ignore storage errors
  }
}

// ============================================================================
// 16. Cloud-Persisted ECDSA Signed Compliance Certificates & Bench QA Runs
// ============================================================================

export interface CloudSignedCertificateInput {
  certificateId: string;
  issuedAtIso: string;
  kid: string;
  sha256DigestHex: string;
  signatureBase64Url: string;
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
  sharedWithEmails?: string[];
}

export interface CloudBenchQaRunRecord {
  id: string;
  deviceKey: string;
  oem: string;
  model: string;
  transport: string;
  signedOffBy: string;
  signedOffAtIso: string;
  passedChecks: string[];
  notes: string;
  sharedWithEmails?: string[];
}

export async function listSignedComplianceCertificates(
  uid: string
): Promise<CloudSignedCertificateInput[]> {
  if (!uid) return [];
  const colPath = 'signed_certificates';
  try {
    const q = query(collection(db, colPath), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    const items: CloudSignedCertificateInput[] = snap.docs
      .filter((d) => d.data().ownerConsentAttested === true)
      .map((d) => {
        const data = d.data();
        const certId = String(data.certificateId || d.id);
        const issuedAtIso = String(data.issuedAtIso || '');
        return {
          certificateId: certId,
          issuedAtIso,
          kid: String(data.kid || ''),
          sha256DigestHex: String(data.sha256DigestHex || ''),
          signatureBase64Url: String(data.signatureBase64Url || ''),
          payload: {
            certificateId: certId,
            issuedAtIso,
            organization: String(data.organization || ''),
            technician: String(data.technician || ''),
            deviceOem: String(data.deviceOem || ''),
            deviceModel: String(data.deviceModel || ''),
            serialOrImei: String(data.serialOrImei || ''),
            platform: data.platform === 'ios' ? 'ios' : 'android',
            wipeStandard: String(data.wipeStandard || ''),
            wipeResult: data.wipeResult === 'PASS' ? 'PASS' : 'VERIFIED_READY',
            qcChecksPassed: Array.isArray(data.qcChecksPassed)
              ? data.qcChecksPassed.map((x: unknown) => String(x)).slice(0, 24)
              : [],
            ownerConsentAttested: true as const,
            complianceScope: String(data.complianceScope || ''),
          },
        };
      });
    items.sort((a, b) => (b.issuedAtIso || '').localeCompare(a.issuedAtIso || ''));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveSignedComplianceCertificate(
  uid: string,
  cert: CloudSignedCertificateInput & {
    publicProof?: {
      canonicalPublicJson: string;
      publicSha256Hex: string;
      publicSignatureBase64Url: string;
    };
  }
): Promise<string | null> {
  if (!uid || !cert.payload?.ownerConsentAttested) return null;
  const safeCertId = sanitizeFirestoreDocId(cert.certificateId, 'PS-CERT').slice(0, 64);
  const sha = String(cert.sha256DigestHex || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha)) return null;
  const sig = clampString(cert.signatureBase64Url, '', 512);
  if (sig.length < 16) return null;

  const qcChecksPassed = Array.isArray(cert.payload.qcChecksPassed)
    ? cert.payload.qcChecksPassed
        .map((c) => clampOptionalString(c, 80))
        .filter(Boolean)
        .slice(0, 24)
    : [];

  const safeShared = Array.isArray(cert.sharedWithEmails)
    ? cert.sharedWithEmails
        .map((e) => clampOptionalString(e, 160).toLowerCase())
        .filter((e) => e.includes('@'))
        .slice(0, 25)
    : [];

  const issuedAtIso = clampString(cert.issuedAtIso, new Date().toISOString(), 64);
  const kid = clampString(cert.kid, 'vendor-ecdsa-p256', 64);
  const organization = clampString(cert.payload.organization, 'Authorized Refurbishment Facility', 100);
  const deviceOem = clampString(cert.payload.deviceOem, 'Android', 60);
  const deviceModel = clampString(cert.payload.deviceModel, 'Device', 80);
  const platform: 'android' | 'ios' = cert.payload.platform === 'ios' ? 'ios' : 'android';
  const wipeStandard = clampString(cert.payload.wipeStandard, 'NIST SP 800-88 Rev. 1 Clear / Purge', 100);
  const wipeResult: 'PASS' | 'VERIFIED_READY' = cert.payload.wipeResult === 'PASS' ? 'PASS' : 'VERIFIED_READY';
  const complianceScope = clampString(
    cert.payload.complianceScope,
    'Authorized owner-consented enterprise fleet staging, diagnostics, and refurbishment only.',
    320
  );

  const privateDocData = {
    certificateId: safeCertId,
    ownerUid: uid,
    issuedAtIso,
    kid,
    sha256DigestHex: sha,
    signatureBase64Url: sig,
    organization,
    technician: clampString(cert.payload.technician, 'Certified Bench Operator', 80),
    deviceOem,
    deviceModel,
    serialOrImei: clampString(cert.payload.serialOrImei, 'UNKNOWN', 80),
    platform,
    wipeStandard,
    wipeResult,
    qcChecksPassed,
    ownerConsentAttested: true,
    complianceScope,
    ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const pubSha = sanitizeSha256(cert.publicProof?.publicSha256Hex);
  const pubSig = clampOptionalString(cert.publicProof?.publicSignatureBase64Url, 512);
  const docPath = `signed_certificates/${safeCertId}`;

  try {
    if (pubSha && pubSig.length >= 16) {
      // Atomic Pillar-7 writeBatch linking private certificate + zero-PII public QR proof
      const batch = writeBatch(db);
      batch.set(doc(db, 'signed_certificates', safeCertId), privateDocData);
      batch.set(doc(db, 'public_cert_verifications', safeCertId), {
        certificateId: safeCertId,
        ownerUid: uid,
        issuedAtIso,
        kid,
        fullPayloadDigestSha256: sha,
        publicSha256Hex: pubSha,
        publicSignatureBase64Url: pubSig,
        organization,
        deviceOem,
        deviceModel,
        platform,
        wipeStandard,
        wipeResult,
        qcCheckCount: qcChecksPassed.length,
        complianceScope,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } else {
      await setDoc(doc(db, 'signed_certificates', safeCertId), privateDocData);
    }
    return safeCertId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
}

export interface PublicCertificateVerificationRecord {
  certificateId: string;
  issuedAtIso: string;
  kid: string;
  fullPayloadDigestSha256: string;
  publicSha256Hex: string;
  publicSignatureBase64Url: string;
  organization: string;
  deviceOem: string;
  deviceModel: string;
  platform: 'android' | 'ios';
  wipeStandard: string;
  wipeResult: 'PASS' | 'VERIFIED_READY';
  qcCheckCount: number;
  complianceScope: string;
}

export async function getPublicCertificateVerification(
  certificateId: string
): Promise<PublicCertificateVerificationRecord | null> {
  const safeId = sanitizeFirestoreDocId(certificateId, '').slice(0, 64);
  if (!safeId || safeId !== certificateId.trim()) return null;
  const docPath = `public_cert_verifications/${safeId}`;
  try {
    const snap = await getDoc(doc(db, 'public_cert_verifications', safeId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      certificateId: String(d.certificateId || snap.id),
      issuedAtIso: String(d.issuedAtIso || ''),
      kid: String(d.kid || ''),
      fullPayloadDigestSha256: String(d.fullPayloadDigestSha256 || ''),
      publicSha256Hex: String(d.publicSha256Hex || ''),
      publicSignatureBase64Url: String(d.publicSignatureBase64Url || ''),
      organization: String(d.organization || ''),
      deviceOem: String(d.deviceOem || ''),
      deviceModel: String(d.deviceModel || ''),
      platform: d.platform === 'ios' ? 'ios' : 'android',
      wipeStandard: String(d.wipeStandard || ''),
      wipeResult: d.wipeResult === 'PASS' ? 'PASS' : 'VERIFIED_READY',
      qcCheckCount: typeof d.qcCheckCount === 'number' ? d.qcCheckCount : 0,
      complianceScope: String(d.complianceScope || ''),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

export async function listBenchQaRuns(uid: string): Promise<CloudBenchQaRunRecord[]> {
  if (!uid) return [];
  const colPath = 'bench_qa_runs';
  try {
    const q = query(collection(db, colPath), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    const items: CloudBenchQaRunRecord[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        deviceKey: String(data.deviceKey || d.id),
        oem: String(data.oem || ''),
        model: String(data.model || ''),
        transport: String(data.transport || ''),
        signedOffBy: String(data.signedOffBy || ''),
        signedOffAtIso: String(data.signedOffAtIso || ''),
        passedChecks: Array.isArray(data.passedChecks)
          ? data.passedChecks.map((x: unknown) => String(x)).slice(0, 24)
          : [],
        notes: String(data.notes || ''),
      };
    });
    items.sort((a, b) => (b.signedOffAtIso || '').localeCompare(a.signedOffAtIso || ''));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveBenchQaRun(
  uid: string,
  run: Omit<CloudBenchQaRunRecord, 'id'> & { id?: string }
): Promise<string | null> {
  if (!uid) return null;
  const safeId = sanitizeFirestoreDocId(run.id || `qa_${Date.now()}`, 'qa').slice(0, 128);
  const passedChecks = Array.isArray(run.passedChecks)
    ? run.passedChecks
        .map((c) => clampOptionalString(c, 80))
        .filter(Boolean)
        .slice(0, 24)
    : [];
  const safeShared = Array.isArray(run.sharedWithEmails)
    ? run.sharedWithEmails
        .map((e) => clampOptionalString(e, 160).toLowerCase())
        .filter((e) => e.includes('@'))
        .slice(0, 25)
    : [];

  const docPath = `bench_qa_runs/${safeId}`;
  try {
    await setDoc(doc(db, 'bench_qa_runs', safeId), {
      id: safeId,
      ownerUid: uid,
      deviceKey: clampString(run.deviceKey, `${run.oem}_${run.model}`, 120),
      oem: clampString(run.oem, 'Android', 60),
      model: clampString(run.model, 'Handset', 100),
      transport: clampString(run.transport, 'Android USB OTG / Termux', 80),
      signedOffBy: clampString(run.signedOffBy, 'Bench Operator', 120),
      signedOffAtIso: clampString(run.signedOffAtIso, new Date().toISOString(), 64),
      passedChecks,
      notes: clampOptionalString(run.notes, 400),
      ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return safeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
}

export type CloudOperationalAuditCategory =
  | 'hardware_action'
  | 'firmware_safety'
  | 'certificate'
  | 'apple_mdm'
  | 'licensing'
  | 'qa_signoff'
  | 'webhook'
  | 'recovery_triage'
  | 'security';

export interface CloudOperationalAuditEventRecord {
  id: string;
  timestampIso: string;
  actorEmail: string;
  category: CloudOperationalAuditCategory;
  action: string;
  severity: 'info' | 'warn' | 'critical';
  targetDevice: string;
  outcome: 'success' | 'blocked' | 'failed';
  detail: string;
  prevDigestSha256: string;
  entryDigestSha256: string;
  sharedWithEmails?: string[];
}

const VALID_AUDIT_CATEGORIES = new Set<CloudOperationalAuditCategory>([
  'hardware_action',
  'firmware_safety',
  'certificate',
  'apple_mdm',
  'licensing',
  'qa_signoff',
  'webhook',
  'recovery_triage',
  'security',
]);

async function computeSha256HexBrowser(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function listOperationalAuditEvents(
  uid: string
): Promise<CloudOperationalAuditEventRecord[]> {
  if (!uid) return [];
  const colPath = 'operational_audit_events';
  try {
    const q = query(collection(db, colPath), where('ownerUid', '==', uid), limit(100));
    const snap = await getDocs(q);
    const items: CloudOperationalAuditEventRecord[] = snap.docs.map((d) => {
      const data = d.data();
      const cat = VALID_AUDIT_CATEGORIES.has(data.category)
        ? (data.category as CloudOperationalAuditCategory)
        : 'hardware_action';
      return {
        id: String(data.id || d.id),
        timestampIso: String(data.timestampIso || ''),
        actorEmail: String(data.actorEmail || ''),
        category: cat,
        action: String(data.action || ''),
        severity:
          data.severity === 'critical' || data.severity === 'warn' ? data.severity : 'info',
        targetDevice: String(data.targetDevice || ''),
        outcome:
          data.outcome === 'blocked' || data.outcome === 'failed' ? data.outcome : 'success',
        detail: String(data.detail || ''),
        prevDigestSha256: String(data.prevDigestSha256 || ''),
        entryDigestSha256: String(data.entryDigestSha256 || ''),
      };
    });
    items.sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveOperationalAuditEvent(
  uid: string,
  event: Partial<CloudOperationalAuditEventRecord> & {
    action: string;
    detail: string;
    category?: CloudOperationalAuditCategory;
  }
): Promise<string | null> {
  if (!uid) return null;
  const safeId = sanitizeFirestoreDocId(
    event.id || `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    'aud'
  ).slice(0, 128);
  const timestampIso = clampString(event.timestampIso, new Date().toISOString(), 64);
  const actorEmail = clampString(event.actorEmail, 'bench-operator@powerstage.local', 160);
  const category: CloudOperationalAuditCategory =
    event.category && VALID_AUDIT_CATEGORIES.has(event.category)
      ? event.category
      : 'hardware_action';
  const action = clampString(event.action, 'hardware_operation', 120);
  const severity: 'info' | 'warn' | 'critical' =
    event.severity === 'critical' || event.severity === 'warn' ? event.severity : 'info';
  const targetDevice = clampOptionalString(event.targetDevice, 160);
  const outcome: 'success' | 'blocked' | 'failed' =
    event.outcome === 'blocked' || event.outcome === 'failed' ? event.outcome : 'success';
  const detail = clampString(event.detail, action, 500);

  const genesisHex = '0'.repeat(64);
  const prevDigestSha256 = sanitizeSha256(event.prevDigestSha256) || genesisHex;
  const providedEntryDigest = sanitizeSha256(event.entryDigestSha256);
  const entryDigestSha256 =
    providedEntryDigest ||
    (await computeSha256HexBrowser(
      JSON.stringify({
        id: safeId,
        timestampIso,
        actorEmail,
        category,
        action,
        severity,
        targetDevice,
        outcome,
        detail,
        prevDigestSha256,
      })
    ));

  const safeShared = Array.isArray(event.sharedWithEmails)
    ? event.sharedWithEmails
        .map((e) => clampOptionalString(e, 160).toLowerCase())
        .filter((e) => e.includes('@'))
        .slice(0, 25)
    : [];

  const docPath = `operational_audit_events/${safeId}`;
  try {
    await setDoc(doc(db, 'operational_audit_events', safeId), {
      id: safeId,
      ownerUid: uid,
      timestampIso,
      actorEmail,
      category,
      action,
      severity,
      targetDevice,
      outcome,
      detail,
      prevDigestSha256,
      entryDigestSha256,
      ...(safeShared.length > 0 ? { sharedWithEmails: safeShared } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return safeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }
}
