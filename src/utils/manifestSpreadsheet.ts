/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as XLSX from 'xlsx';

export interface ManifestDeviceRow {
  rowNumber: number;
  serialNumber: string;
  imei: string;
  deviceModel: string;
  oemProfile: string;
  batchCode: string;
  notes: string;
}

export interface ShiftRunLookupItem {
  id: string;
  recordedAtIso: string;
  deviceSerial: string;
  deviceModel: string;
  transport: string;
  operator: string;
  durationMs: number;
  outcome: 'success' | 'failed';
  rawStatus: 'completed' | 'failed' | 'partial';
  receiptSha256?: string;
  verificationOutput?: string;
}

export interface ReconciledManifestDevice extends ManifestDeviceRow {
  status: 'passed' | 'failed' | 'pending';
  matchedRunId?: string;
  matchedAtIso?: string;
  matchedTransport?: string;
  matchedOperator?: string;
  matchedDurationMs?: number;
  receiptSha256?: string;
  diagnosticNote?: string;
}

export interface ParsedManifestResult {
  rows: ManifestDeviceRow[];
  skippedCount: number;
  sheetName: string;
  detectedColumns: string[];
}

const MAX_MANIFEST_ROWS = 2500;

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizeIdentifier(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function pickField(
  record: Record<string, unknown>,
  normalizedHeaders: Array<{ original: string; norm: string }>,
  aliases: string[]
): string {
  for (const alias of aliases) {
    const hit = normalizedHeaders.find((h) => h.norm === alias);
    if (hit) {
      const val = record[hit.original];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return String(val).trim();
      }
    }
  }
  return '';
}

export async function parseManifestSpreadsheet(file: File): Promise<ParsedManifestResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded spreadsheet contains no readable worksheets.');
  }

  const worksheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
    defval: '',
    raw: false,
  });

  if (!rawRows || rawRows.length === 0) {
    throw new Error('No device rows were found in the first worksheet.');
  }

  const firstKeys = Object.keys(rawRows[0]);
  const normalizedHeaders = firstKeys.map((k) => ({
    original: k,
    norm: normalizeKey(k),
  }));

  const serialAliases = [
    'serial',
    'serial_number',
    'serialnumber',
    'serial_no',
    'sn',
    'device_serial',
    'deviceserial',
    'unit_serial',
    'asset_serial',
  ];
  const imeiAliases = ['imei', 'imei1', 'imei_1', 'imei_number', 'meid', 'esn'];
  const modelAliases = ['model', 'device_model', 'devicemodel', 'device', 'handset', 'product', 'sku'];
  const oemAliases = ['oem', 'manufacturer', 'brand', 'oem_profile', 'profile', 'vendor'];
  const batchAliases = ['batch', 'batch_code', 'batch_id', 'lot', 'pallet', 'crate', 'manifest_batch'];
  const notesAliases = ['notes', 'note', 'comments', 'comment', 'condition', 'grade'];

  const hasKnownSerialOrImeiColumn = normalizedHeaders.some(
    (h) => serialAliases.includes(h.norm) || imeiAliases.includes(h.norm)
  );

  const seenKeys = new Set<string>();
  const rows: ManifestDeviceRow[] = [];
  let skippedCount = 0;

  for (let i = 0; i < rawRows.length; i += 1) {
    if (rows.length >= MAX_MANIFEST_ROWS) {
      skippedCount += rawRows.length - i;
      break;
    }

    const rec = rawRows[i];
    let serial = pickField(rec, normalizedHeaders, serialAliases);
    const imei = pickField(rec, normalizedHeaders, imeiAliases);

    // Fallback for single-column raw serial/IMEI lists without standard headers
    if (!serial && !imei && !hasKnownSerialOrImeiColumn && firstKeys.length > 0) {
      const firstVal = String(rec[firstKeys[0]] ?? '').trim();
      if (firstVal) {
        serial = firstVal;
      }
    }

    const primaryId = normalizeIdentifier(serial || imei);
    if (!primaryId) {
      skippedCount += 1;
      continue;
    }

    const dedupeKey = `${normalizeIdentifier(serial)}|${normalizeIdentifier(imei)}`;
    if (seenKeys.has(dedupeKey)) {
      skippedCount += 1;
      continue;
    }
    seenKeys.add(dedupeKey);

    rows.push({
      rowNumber: rows.length + 1,
      serialNumber: serial || imei,
      imei,
      deviceModel: pickField(rec, normalizedHeaders, modelAliases) || 'Android Target',
      oemProfile: pickField(rec, normalizedHeaders, oemAliases),
      batchCode: pickField(rec, normalizedHeaders, batchAliases),
      notes: pickField(rec, normalizedHeaders, notesAliases),
    });
  }

  if (rows.length === 0) {
    throw new Error(
      'Could not find any Serial Number or IMEI values. Include a "Serial" or "IMEI" column header.'
    );
  }

  return {
    rows,
    skippedCount,
    sheetName,
    detectedColumns: firstKeys,
  };
}

export function reconcileManifestWithRuns(
  manifestRows: ManifestDeviceRow[],
  runs: ShiftRunLookupItem[]
): ReconciledManifestDevice[] {
  // Runs arrive sorted newest-first; keep first seen run per serial/IMEI as latest state
  const byIdentifier = new Map<string, ShiftRunLookupItem>();

  for (const run of runs) {
    const serialKey = normalizeIdentifier(run.deviceSerial || '');
    if (serialKey && !byIdentifier.has(serialKey)) {
      byIdentifier.set(serialKey, run);
    }

    if (run.verificationOutput) {
      const imeiMatch = run.verificationOutput.match(/IMEI=([A-Za-z0-9_-]+)/i);
      if (imeiMatch && imeiMatch[1] && imeiMatch[1].toUpperCase() !== 'N/A') {
        const imeiKey = normalizeIdentifier(imeiMatch[1]);
        if (imeiKey && !byIdentifier.has(imeiKey)) {
          byIdentifier.set(imeiKey, run);
        }
      }
    }
  }

  return manifestRows.map((row) => {
    const serialKey = normalizeIdentifier(row.serialNumber);
    const imeiKey = normalizeIdentifier(row.imei);
    const matched =
      (serialKey ? byIdentifier.get(serialKey) : undefined) ||
      (imeiKey ? byIdentifier.get(imeiKey) : undefined);

    if (!matched) {
      return {
        ...row,
        status: 'pending',
      };
    }

    return {
      ...row,
      status: matched.outcome === 'success' ? 'passed' : 'failed',
      matchedRunId: matched.id,
      matchedAtIso: matched.recordedAtIso,
      matchedTransport: matched.transport,
      matchedOperator: matched.operator,
      matchedDurationMs: matched.durationMs,
      receiptSha256: matched.receiptSha256,
      diagnosticNote: matched.verificationOutput,
    };
  });
}

export function exportReconciledManifestWorkbook(
  devices: ReconciledManifestDevice[],
  manifestName: string,
  format: 'xlsx' | 'csv'
): string {
  const sheetRows = devices.map((d) => ({
    'Row #': d.rowNumber,
    'Serial Number': d.serialNumber,
    IMEI: d.imei || '',
    Model: d.deviceModel,
    OEM: d.oemProfile || '',
    Batch: d.batchCode || '',
    'Staging Status': d.status.toUpperCase(),
    'Latency (ms)': d.matchedDurationMs && d.matchedDurationMs > 0 ? d.matchedDurationMs : '',
    Transport: d.matchedTransport || '',
    Operator: d.matchedOperator || '',
    'Last Staged At': d.matchedAtIso || '',
    'Receipt SHA-256': d.receiptSha256 || '',
    Notes: d.diagnosticNote || d.notes || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(sheetRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Staging Manifest');

  const safeBase = manifestName
    .replace(/\.(csv|xlsx|xls)$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'PowerStage-Manifest';
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `${safeBase}-Reconciled-${dateStamp}.${format}`;

  XLSX.writeFile(workbook, filename, {
    bookType: format === 'csv' ? 'csv' : 'xlsx',
  });
  return filename;
}

export function downloadManifestTemplate(format: 'xlsx' | 'csv'): string {
  const sampleRows = [
    {
      Serial: 'R5CW804K91P',
      IMEI: '358912091140211',
      Model: 'Samsung Galaxy S24',
      OEM: 'Samsung',
      Batch: 'LOT-2026-A',
      Notes: 'Grade A Incoming',
    },
    {
      Serial: '4A121FDJH00391',
      IMEI: '356741088401922',
      Model: 'Google Pixel 9 Pro',
      OEM: 'Google',
      Batch: 'LOT-2026-A',
      Notes: 'Day-0 Zero-Touch',
    },
    {
      Serial: '23184522501482',
      IMEI: '354490127780104',
      Model: 'Zebra TC52',
      OEM: 'Zebra',
      Batch: 'WAREHOUSE-SCAN',
      Notes: 'MX StageNow',
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Device Manifest');

  const filename = `PowerStage-Manifest-Template.${format}`;
  XLSX.writeFile(workbook, filename, {
    bookType: format === 'csv' ? 'csv' : 'xlsx',
  });
  return filename;
}
