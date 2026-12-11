/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  parseUfdManifest,
  countHexBitDifferences,
  computeSha256Hex,
  type ParsedUfdManifest,
} from './ufdStreamVerifier';

export interface KnownGoodHashLedgerRecord {
  id: string;
  caseNumber: string;
  imei: string;
  deviceModel: string;
  extractionFile: string;
  extractionType: string;
  expectedSha256: string;
  expectedMd5: string;
  expectedBytes: number;
  recordedAtIso: string;
  source: 'live_acquisition' | 'imported_ledger' | 'examiner_enrolled';
  operator: string;
}

export interface UfdAuditInput {
  id: string;
  fileName: string;
  rawText: string;
  origin: 'live_usb_extraction' | 'stream_acquisition' | 'uploaded_ufd';
  extractedAtIso?: string;
}

export type CrossReferenceVerdict =
  | 'LEDGER_VERIFIED'
  | 'HASH_CONFLICT'
  | 'UNREGISTERED_UFD'
  | 'MALFORMED_UFD';

export interface UfdCrossReferenceResult {
  ufdId: string;
  fileName: string;
  origin: UfdAuditInput['origin'];
  extractedAtIso: string;
  parsed: ParsedUfdManifest;
  deviceModel: string;
  operatorName: string;
  extractionType: string;
  verdict: CrossReferenceVerdict;
  matchedLedgerRecord: KnownGoodHashLedgerRecord | null;
  conflictReason: string | null;
  bitDiffCount: number;
  md5Match: boolean | null;
  byteSizeMatch: boolean | null;
}

export interface MasterCrossReferenceBatchSummary {
  results: UfdCrossReferenceResult[];
  totalChecked: number;
  verifiedCount: number;
  conflictCount: number;
  unregisteredCount: number;
  malformedCount: number;
  auditDigestSha256: string;
  auditedAtIso: string;
}

export function extractExtendedUfdMetadata(rawText: string): {
  parsed: ParsedUfdManifest;
  deviceModel: string;
  operatorName: string;
  extractionType: string;
} {
  const parsed = parseUfdManifest(rawText);
  let deviceModel = '';
  let operatorName = '';
  let extractionType = '';
  let section = '';

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).toLowerCase();
      continue;
    }
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();

    if (section === 'deviceinformation' && key === 'Model') {
      deviceModel = val;
    } else if (section === 'session' && key === 'OperatorName') {
      operatorName = val;
    } else if (section === 'general' && key === 'ExtractionType') {
      extractionType = val;
    }
  }

  return { parsed, deviceModel, operatorName, extractionType };
}

/**
 * Cross-references a single extracted .UFD manifest against the Known-Good Master Hash Ledger.
 * Detects exact known-good matches, MD5/byte anomalies, and hash/metadata conflicts.
 */
export function crossReferenceUfdAgainstMasterLedger(
  ufd: UfdAuditInput,
  masterLedger: KnownGoodHashLedgerRecord[]
): UfdCrossReferenceResult {
  const { parsed, deviceModel, operatorName, extractionType } = extractExtendedUfdMetadata(
    ufd.rawText
  );
  const extractedAtIso = ufd.extractedAtIso || new Date().toISOString();
  const sha = (parsed.expectedSha256 || '').trim().toLowerCase();
  const md5 = (parsed.expectedMd5 || '').trim().toLowerCase();

  if (!sha || !/^[a-f0-9]{64}$/.test(sha)) {
    return {
      ufdId: ufd.id,
      fileName: ufd.fileName,
      origin: ufd.origin,
      extractedAtIso,
      parsed,
      deviceModel,
      operatorName,
      extractionType,
      verdict: 'MALFORMED_UFD',
      matchedLedgerRecord: null,
      conflictReason: 'Missing or invalid 64-hex SHA-256 digest under [Hash] in .UFD manifest.',
      bitDiffCount: 0,
      md5Match: null,
      byteSizeMatch: null,
    };
  }

  // 1. Primary lookup by exact SHA-256 digest
  const exactShaMatch = masterLedger.find(
    (rec) => rec.expectedSha256.trim().toLowerCase() === sha
  );

  if (exactShaMatch) {
    const md5Ok =
      !md5 || !exactShaMatch.expectedMd5 || md5 === exactShaMatch.expectedMd5.trim().toLowerCase();
    const bytesOk =
      parsed.totalSizeBytes === 0 ||
      exactShaMatch.expectedBytes === 0 ||
      parsed.totalSizeBytes === exactShaMatch.expectedBytes;

    if (md5Ok && bytesOk) {
      return {
        ufdId: ufd.id,
        fileName: ufd.fileName,
        origin: ufd.origin,
        extractedAtIso,
        parsed,
        deviceModel: deviceModel || exactShaMatch.deviceModel,
        operatorName: operatorName || exactShaMatch.operator,
        extractionType: extractionType || exactShaMatch.extractionType,
        verdict: 'LEDGER_VERIFIED',
        matchedLedgerRecord: exactShaMatch,
        conflictReason: null,
        bitDiffCount: 0,
        md5Match: md5Ok,
        byteSizeMatch: bytesOk,
      };
    }

    const reasons: string[] = [];
    if (!md5Ok) {
      reasons.push(`MD5 mismatch (.UFD ${md5} vs Ledger ${exactShaMatch.expectedMd5})`);
    }
    if (!bytesOk) {
      reasons.push(
        `Byte length mismatch (.UFD ${parsed.totalSizeBytes.toLocaleString()} B vs Ledger ${exactShaMatch.expectedBytes.toLocaleString()} B)`
      );
    }

    return {
      ufdId: ufd.id,
      fileName: ufd.fileName,
      origin: ufd.origin,
      extractedAtIso,
      parsed,
      deviceModel: deviceModel || exactShaMatch.deviceModel,
      operatorName: operatorName || exactShaMatch.operator,
      extractionType: extractionType || exactShaMatch.extractionType,
      verdict: 'HASH_CONFLICT',
      matchedLedgerRecord: exactShaMatch,
      conflictReason: reasons.join('; '),
      bitDiffCount: 0,
      md5Match: md5Ok,
      byteSizeMatch: bytesOk,
    };
  }

  // 2. Secondary collision check by ExtractionFile, CaseNumber, or IMEI
  const normFile = parsed.extractionFile.trim().toLowerCase();
  const normCase = parsed.caseNumber.trim().toLowerCase();
  const normImei = parsed.imei.trim();

  const identityCollision = masterLedger.find((rec) => {
    const fileMatch = Boolean(normFile) && rec.extractionFile.trim().toLowerCase() === normFile;
    const caseMatch = Boolean(normCase) && rec.caseNumber.trim().toLowerCase() === normCase;
    const imeiMatch = Boolean(normImei) && rec.imei.trim() === normImei;
    return fileMatch || (caseMatch && imeiMatch) || (caseMatch && !normImei);
  });

  if (identityCollision) {
    const diffBits = countHexBitDifferences(sha, identityCollision.expectedSha256);
    const md5Ok =
      !md5 || !identityCollision.expectedMd5
        ? null
        : md5 === identityCollision.expectedMd5.trim().toLowerCase();
    const bytesOk =
      parsed.totalSizeBytes === 0 || identityCollision.expectedBytes === 0
        ? null
        : parsed.totalSizeBytes === identityCollision.expectedBytes;

    return {
      ufdId: ufd.id,
      fileName: ufd.fileName,
      origin: ufd.origin,
      extractedAtIso,
      parsed,
      deviceModel: deviceModel || identityCollision.deviceModel,
      operatorName: operatorName || identityCollision.operator,
      extractionType: extractionType || identityCollision.extractionType,
      verdict: 'HASH_CONFLICT',
      matchedLedgerRecord: identityCollision,
      conflictReason: `Extracted .UFD SHA-256 diverges from known-good master ledger baseline (${diffBits}/256 SHA-256 bits differ for ${identityCollision.extractionFile || identityCollision.caseNumber}).`,
      bitDiffCount: diffBits,
      md5Match: md5Ok,
      byteSizeMatch: bytesOk,
    };
  }

  // 3. Valid .UFD not yet present in Master Ledger
  return {
    ufdId: ufd.id,
    fileName: ufd.fileName,
    origin: ufd.origin,
    extractedAtIso,
    parsed,
    deviceModel,
    operatorName,
    extractionType,
    verdict: 'UNREGISTERED_UFD',
    matchedLedgerRecord: null,
    conflictReason: null,
    bitDiffCount: 0,
    md5Match: null,
    byteSizeMatch: null,
  };
}

export async function crossReferenceAllUfdManifests(
  ufds: UfdAuditInput[],
  masterLedger: KnownGoodHashLedgerRecord[]
): Promise<MasterCrossReferenceBatchSummary> {
  const results = ufds.map((u) => crossReferenceUfdAgainstMasterLedger(u, masterLedger));

  const verifiedCount = results.filter((r) => r.verdict === 'LEDGER_VERIFIED').length;
  const conflictCount = results.filter((r) => r.verdict === 'HASH_CONFLICT').length;
  const unregisteredCount = results.filter((r) => r.verdict === 'UNREGISTERED_UFD').length;
  const malformedCount = results.filter((r) => r.verdict === 'MALFORMED_UFD').length;

  const canonicalSummary = results
    .map(
      (r) =>
        `${r.fileName}|${r.parsed.expectedSha256}|${r.matchedLedgerRecord?.expectedSha256 || 'NONE'}|${r.verdict}|${r.bitDiffCount}`
    )
    .join('\n');

  const auditDigestSha256 = await computeSha256Hex(new TextEncoder().encode(canonicalSummary || 'EMPTY'));

  return {
    results,
    totalChecked: results.length,
    verifiedCount,
    conflictCount,
    unregisteredCount,
    malformedCount,
    auditDigestSha256,
    auditedAtIso: new Date().toISOString(),
  };
}

/**
 * Parses imported JSON or CSV Known-Good Forensic Acquisition Master Hash Ledgers.
 */
export function parseImportedMasterLedgerFile(
  rawText: string,
  operatorFallback = 'Imported Examiner'
): KnownGoodHashLedgerRecord[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  // JSON array or object { records: [...] } / { exhibits: [...] }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    const arr: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.records)
      ? parsed.records
      : Array.isArray(parsed?.ledger)
      ? parsed.ledger
      : [];

    const out: KnownGoodHashLedgerRecord[] = [];
    for (let i = 0; i < arr.length; i++) {
      const row = arr[i];
      const sha = String(
        row?.expectedSha256 || row?.sha256 || row?.SHA256 || row?.hash || ''
      )
        .trim()
        .toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sha)) continue;
      out.push({
        id: String(row?.id || `imp-${Date.now()}-${i}`),
        caseNumber: String(row?.caseNumber || row?.case || 'IMPORTED-CASE'),
        imei: String(row?.imei || row?.IMEI || ''),
        deviceModel: String(row?.deviceModel || row?.model || 'Imported Evidence Device'),
        extractionFile: String(row?.extractionFile || row?.fileName || ''),
        extractionType: String(row?.extractionType || 'File System (Advanced Logical)'),
        expectedSha256: sha,
        expectedMd5: String(row?.expectedMd5 || row?.md5 || row?.MD5 || '').trim().toLowerCase(),
        expectedBytes: Number(row?.expectedBytes || row?.byteLength || row?.bytes || 0) || 0,
        recordedAtIso: String(row?.recordedAtIso || new Date().toISOString()),
        source: 'imported_ledger',
        operator: String(row?.operator || operatorFallback),
      });
    }
    return out;
  }

  // CSV lines: caseNumber,imei,deviceModel,extractionFile,sha256[,md5,bytes]
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: KnownGoodHashLedgerRecord[] = [];

  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    if (i === 0 && /sha256|hash/i.test(lines[i])) continue;

    const shaIdx = cols.findIndex((c) => /^[a-f0-9]{64}$/i.test(c));
    if (shaIdx === -1) continue;
    const sha = cols[shaIdx].toLowerCase();
    const md5Col = cols.find((c) => /^[a-f0-9]{32}$/i.test(c))?.toLowerCase() || '';
    const bytesCol = cols.find((c, idx) => idx !== shaIdx && /^\d{4,}$/.test(c) && c.length !== 15);

    out.push({
      id: `csv-${Date.now()}-${i}`,
      caseNumber: cols[0] || `CSV-CASE-${i + 1}`,
      imei: cols[1] && /^\d{14,16}$/.test(cols[1]) ? cols[1] : '',
      deviceModel: cols[2] || 'Imported Device',
      extractionFile: cols[3] || '',
      extractionType: 'Imported CSV Baseline',
      expectedSha256: sha,
      expectedMd5: md5Col,
      expectedBytes: bytesCol ? Number(bytesCol) : 0,
      recordedAtIso: new Date().toISOString(),
      source: 'imported_ledger',
      operator: operatorFallback,
    });
  }

  return out;
}
