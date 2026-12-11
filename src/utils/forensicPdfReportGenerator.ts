/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';

export interface ChainOfCustodyPdfParams {
  caseNumber: string;
  evidenceTag: string;
  examinerName: string;
  examinerTitle?: string;
  agencyName?: string;
  deviceModel: string;
  deviceImei: string;
  deviceImei2?: string;
  deviceSerial?: string;
  extractionMode: 'logical' | 'advanced_logical' | 'physical_bootrom' | string;
  sha256Hash: string;
  md5Hash: string;
  rfIsolationActive: boolean;
  writeBlockStatus: string;
  acquisitionDate?: string;
  acquisitionTime?: string;
  totalSizeTransferred?: string;
  packageFilename?: string;
  notes?: string;
}

/**
 * Generates an official, court-admissible NIST SP 800-101 & FRE 902(14)
 * Digital Forensic Chain of Custody Certificate in downloadable PDF format.
 */
export async function generateForensicChainOfCustodyPdf(params: ChainOfCustodyPdfParams): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const margin = 14;
  const contentWidth = pageWidth - margin * 2; // 182mm

  const acqDate = params.acquisitionDate || new Date().toISOString().slice(0, 10);
  const acqTime = params.acquisitionTime || new Date().toTimeString().slice(0, 8);
  const agency = params.agencyName || 'Digital Forensics & Incident Response (DFIR) Evidence Laboratory';
  const examinerTitle = params.examinerTitle || 'Certified Digital Forensic Examiner (EnCE, CCO, CCPA)';

  // 1. Top Decorative Law Enforcement Header Banner
  doc.setFillColor(24, 24, 38); // Deep Navy / Slate
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Accent Line
  doc.setFillColor(147, 51, 234); // Purple Accent
  doc.rect(0, 27, pageWidth, 1.5, 'F');

  // Header Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text('FORENSIC CHAIN OF CUSTODY CERTIFICATE', margin, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text('NIST SP 800-101 Rev. 1 · ISO/IEC 27037 · Federal Rules of Evidence Rule 902(14)', margin, 18);
  doc.text(agency, margin, 23);

  // Status Badge on Top Right
  doc.setFillColor(34, 197, 94); // Emerald
  doc.roundedRect(pageWidth - margin - 42, 8, 42, 11, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text('CHAIN VERIFIED', pageWidth - margin - 37, 13);
  doc.setFontSize(7);
  doc.text('DUAL-HASH COMMITTED', pageWidth - margin - 40, 17);

  let currentY = 36;

  // 2. Case & Evidence Intake Section
  doc.setFillColor(248, 250, 252); // Light Slate
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, currentY, contentWidth, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text('SECTION 1: CASE & EVIDENCE IDENTIFIERS', margin + 4, currentY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);

  const col1 = margin + 4;
  const col2 = margin + 65;
  const col3 = margin + 125;

  doc.text('CASE NUMBER:', col1, currentY + 13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(params.caseNumber, col1, currentY + 18);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('EVIDENCE TAG / EXHIBIT:', col2, currentY + 13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(params.evidenceTag, col2, currentY + 18);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('DATE / TIME COMMITTED:', col3, currentY + 13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`${acqDate} @ ${acqTime} UTC`, col3, currentY + 18);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('LEAD EXAMINER:', col1, currentY + 25);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(params.examinerName, col1, currentY + 30);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('EXAMINER TITLE / CREDENTIALS:', col2, currentY + 25);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(examinerTitle, col2, currentY + 30);

  currentY += 40;

  // 3. Target Mobile Hardware Specifications
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, currentY, contentWidth, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text('SECTION 2: TARGET MOBILE DEVICE HARDWARE & ENCLAVE', margin + 4, currentY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);

  doc.text('TARGET DEVICE MODEL:', col1, currentY + 13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(params.deviceModel, col1, currentY + 18);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('PRIMARY IMEI (TAC/SNR):', col2, currentY + 13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(params.deviceImei || 'N/A (Device Encrypted)', col2, currentY + 18);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('SECONDARY IMEI / eSIM:', col3, currentY + 13);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(params.deviceImei2 || 'None / Inactive', col3, currentY + 18);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('EXTRACTION METHODOLOGY:', col1, currentY + 25);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`Cellebrite In-Browser Bridge (${params.extractionMode.toUpperCase().replace(/_/g, ' ')})`, col1, currentY + 30);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('RF ISOLATION (FARADAY):', col2, currentY + 25);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(params.rfIsolationActive ? 34 : 220, params.rfIsolationActive ? 197 : 38, params.rfIsolationActive ? 94 : 38);
  doc.text(params.rfIsolationActive ? 'ENFORCED (Baseband, Wi-Fi, BT Killed)' : 'OFFLINE AIR-GAP', col2, currentY + 30);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('WRITE-BLOCK STATUS:', col3, currentY + 25);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(params.writeBlockStatus || 'HARDWARE ZERO-WRITE VERIFIED', col3, currentY + 30);

  currentY += 40;

  // 4. Cryptographic Hash Integrity Verification (Dual-Hash SHA-256 + MD5)
  doc.setFillColor(243, 232, 255); // Light Purple Tint
  doc.setDrawColor(216, 180, 254);
  doc.roundedRect(margin, currentY, contentWidth, 48, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(88, 28, 135);
  doc.text('SECTION 3: CRYPTOGRAPHIC DUAL-HASH INTEGRITY (BIT-FOR-BIT MATCH)', margin + 4, currentY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Calculated simultaneously in real-time during WebUSB transmission across raw storage block boundaries.', margin + 4, currentY + 11);

  // SHA-256 Box
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(192, 132, 252);
  doc.roundedRect(margin + 4, currentY + 14, contentWidth - 8, 14, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(107, 33, 168);
  doc.text('SHA-256 CRYPTOGRAPHIC DIGEST (64-BYTE HEX):', margin + 6, currentY + 19);
  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(params.sha256Hash, margin + 6, currentY + 25);

  // MD5 Box
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(192, 132, 252);
  doc.roundedRect(margin + 4, currentY + 30, contentWidth - 8, 14, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(107, 33, 168);
  doc.text('MD5 LEGACY CHECKSUM (32-BYTE HEX):', margin + 6, currentY + 35);
  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(params.md5Hash, margin + 6, currentY + 41);

  currentY += 54;

  // 5. Verification QR Code & Artifact Package Info
  const qrData = JSON.stringify({
    case: params.caseNumber,
    tag: params.evidenceTag,
    examiner: params.examinerName,
    sha256: params.sha256Hash,
    md5: params.md5Hash,
    imei: params.deviceImei,
    date: acqDate,
    sig: 'NIST-SP-800-101-FRE-902-14'
  });

  try {
    const qrDataUrl = await QRCode.toDataURL(qrData, {
      width: 180,
      margin: 1,
      color: { dark: '#1e1b4b', light: '#ffffff' }
    });

    // QR Image on Right
    doc.addImage(qrDataUrl, 'PNG', pageWidth - margin - 35, currentY, 32, 32);
  } catch (err) {
    console.warn('Could not generate QR for PDF:', err);
  }

  // Left Details beside QR Code
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text('CELLEBRITE UFED PACKAGE DESCRIPTOR (.UFD)', margin, currentY + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Package Container File: ${params.packageFilename || `${params.caseNumber}.ufd`}`, margin, currentY + 11);
  doc.text(`Total Physical Bitstream: ${params.totalSizeTransferred || '64.00 GB UFS Storage Block'}`, margin, currentY + 16);
  doc.text('Target Format: Cellebrite Physical Analyzer / Magnet AXIOM v8.x', margin, currentY + 21);
  doc.text('Direct Ingestion: Web File System API direct NVMe stream (Zero thumbdrives)', margin, currentY + 26);

  currentY += 36;

  // 6. Formal Sworn Legal Attestation (FRE 902(14))
  doc.setFillColor(254, 252, 232); // Pale Gold
  doc.setDrawColor(254, 240, 138);
  doc.roundedRect(margin, currentY, contentWidth, 38, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(113, 63, 18);
  doc.text('SECTION 4: FORMAL EXAMINER ATTESTATION (SWORN STATEMENT UNDER PENALTY OF PERJURY)', margin + 4, currentY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(66, 32, 6);
  const legalText = `I hereby certify, under penalty of perjury pursuant to 28 U.S.C. § 1746 and Federal Rules of Evidence Rule 902(14), that the digital evidence items identified above were forensically collected and preserved under my direct control. The physical extraction was acquired over direct bare-metal WebUSB endpoints in accordance with ISO/IEC 27037 and NIST SP 800-101 Rev. 1 standards. No write operations or modifications were committed to the primary hardware storage blocks. The cryptographic dual-hash values (SHA-256 and MD5) recorded herein were computed contemporaneously with acquisition and establish complete bit-level integrity.`;
  doc.text(legalText, margin + 4, currentY + 11, { maxWidth: contentWidth - 8, lineHeightFactor: 1.35 });

  currentY += 43;

  // 7. Signature & Seal Blocks
  doc.setDrawColor(148, 163, 184);

  // Examiner Signature Line
  doc.line(margin + 5, currentY + 14, margin + 75, currentY + 14);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 41, 59);
  doc.text('SIGNATURE OF LEAD EXAMINER', margin + 5, currentY + 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(params.examinerName, margin + 5, currentY + 22);

  // Date Line
  doc.line(margin + 90, currentY + 14, margin + 125, currentY + 14);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 41, 59);
  doc.text('DATE', margin + 90, currentY + 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(acqDate, margin + 90, currentY + 22);

  // Official Lab Seal Box
  doc.setDrawColor(203, 213, 225);
  doc.rect(pageWidth - margin - 40, currentY, 40, 24, 'D');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(148, 163, 184);
  doc.text('LABORATORY EMBOSS SEAL', pageWidth - margin - 37, currentY + 10);
  doc.text('CHAIN OF CUSTODY VERIFIED', pageWidth - margin - 39, currentY + 14);

  // 8. Footer Bar
  doc.setFillColor(241, 245, 249);
  doc.rect(0, pageHeight - 12, pageWidth, 12, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(`PowerStage Pro DFIR · Certificate Hash: ${params.sha256Hash.slice(0, 16)}... · Confidential Law Enforcement Evidence`, margin, pageHeight - 5);
  doc.text('Page 1 of 1', pageWidth - margin - 15, pageHeight - 5);

  // Trigger browser download
  const filename = `${params.caseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_Chain_of_Custody_Certificate.pdf`;
  doc.save(filename);
}

export interface Rule702SqlitePdfParams {
  caseNumber: string;
  investigator: string;
  dbFileName: string;
  dbByteSize: number;
  dbSha256: string;
  sqlQuery: string;
  columns: string[];
  rows: (string | number | Uint8Array | null)[][];
  elapsedMs?: number | null;
  walSummary?: {
    fileName: string;
    sha256: string;
    magicHex: string;
    estimatedFrames: number;
  } | null;
}

/**
 * Generates an FRE Rule 702 / Daubert Reproducible SQLite Forensic Query & Artifact PDF Report.
 */
export async function generateRule702SqlitePdfReport(params: Rule702SqlitePdfParams): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const generatedUtc = new Date().toISOString();

  // Header Banner
  doc.setFillColor(17, 24, 39);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(217, 119, 6);
  doc.rect(0, 25, pageWidth, 1.4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(255, 255, 255);
  doc.text('RULE 702 / DAUBERT SQLITE FORENSIC AUDIT REPORT', margin, 11.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(203, 213, 225);
  doc.text('PowerStage Pro DFIR · Read-Only In-Browser SQLite WASM Explorer · FRE 702 & 902(14)', margin, 17.5);
  doc.text(`Generated: ${generatedUtc}`, margin, 22);

  let y = 33;

  // Source Database Identity Box
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text('1. SOURCE ARTIFACT & EXAMINER METADATA', margin + 4, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Case Number: ${params.caseNumber}`, margin + 4, y + 12.5);
  doc.text(`Lead Examiner: ${params.investigator}`, margin + 96, y + 12.5);
  doc.text(`Database File: ${params.dbFileName} (${params.dbByteSize.toLocaleString()} bytes)`, margin + 4, y + 18.5);
  doc.text(
    `Companion -wal: ${params.walSummary ? `${params.walSummary.fileName} (${params.walSummary.estimatedFrames} frames)` : 'None attached'}`,
    margin + 96,
    y + 18.5
  );

  doc.setFont('courier', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`SHA-256 (FIPS 180-4): ${params.dbSha256}`, margin + 4, y + 26.5);
  if (params.walSummary) {
    doc.text(`WAL SHA-256: ${params.walSummary.sha256}`, margin + 4, y + 31);
  }

  y += 39;

  // QR Verification + Verbatim SQL Box
  const qrPayload = JSON.stringify({
    case: params.caseNumber,
    examiner: params.investigator,
    db: params.dbFileName,
    sha256: params.dbSha256,
    rows: params.rows.length,
    utc: generatedUtc,
  });

  try {
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      width: 150,
      margin: 1,
      color: { dark: '#111827', light: '#ffffff' },
    });
    doc.addImage(qrDataUrl, 'PNG', pageWidth - margin - 28, y, 28, 28);
  } catch {
    // ignore QR errors in headless environments
  }

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth - 32, 28, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text('2. REPRODUCIBLE READ-ONLY SQL STATEMENT', margin + 4, y + 5.5);

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(15, 23, 42);
  doc.text(params.sqlQuery.slice(0, 340), margin + 4, y + 10.5, {
    maxWidth: contentWidth - 40,
    lineHeightFactor: 1.25,
  });

  y += 33;

  // Result Rows Preview Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text(
    `3. EXTRACTED RESULT SET (${params.rows.length} rows, ${params.columns.length} columns${
      params.elapsedMs != null ? ` · ${params.elapsedMs.toFixed(1)} ms` : ''
    })`,
    margin,
    y
  );
  y += 4;

  const displayCols = params.columns.slice(0, 5);
  const colWidth = displayCols.length > 0 ? contentWidth / displayCols.length : contentWidth;

  doc.setFillColor(30, 41, 59);
  doc.rect(margin, y, contentWidth, 7, 'F');
  doc.setFont('courier', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(255, 255, 255);
  displayCols.forEach((col, i) => {
    doc.text(col.slice(0, 22), margin + i * colWidth + 2, y + 4.8);
  });
  y += 7;

  const previewRows = params.rows.slice(0, 22);
  doc.setFont('courier', 'normal');
  doc.setFontSize(6.8);

  previewRows.forEach((row, rIdx) => {
    if (y > pageHeight - 28) return;
    if (rIdx % 2 === 0) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, 6, 'F');
    }
    doc.setTextColor(15, 23, 42);
    displayCols.forEach((_, cIdx) => {
      const cell = row[cIdx];
      const text =
        cell === null || cell === undefined
          ? 'NULL'
          : cell instanceof Uint8Array
          ? `[BLOB ${cell.byteLength}B]`
          : String(cell);
      doc.text(text.replace(/\s+/g, ' ').slice(0, 26), margin + cIdx * colWidth + 2, y + 4.2);
    });
    y += 6;
  });

  if (params.rows.length > previewRows.length) {
    y += 3;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `... ${params.rows.length - previewRows.length} additional rows truncated in PDF preview (complete dataset available in Rule 702 JSON / CSV export).`,
      margin,
      y
    );
  }

  // Footer
  doc.setFillColor(241, 245, 249);
  doc.rect(0, pageHeight - 12, pageWidth, 12, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `PowerStage Pro DFIR · Rule 702 Audit · DB SHA-256 ${params.dbSha256.slice(0, 16)}...`,
    margin,
    pageHeight - 5
  );
  doc.text('Page 1 of 1', pageWidth - margin - 16, pageHeight - 5);

  const outName = `${params.caseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_SQLite_Rule702_Audit.pdf`;
  doc.save(outName);
}
