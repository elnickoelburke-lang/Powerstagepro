/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import type { ShiftThroughputSummary, ServerStagingRun } from '../components/FleetStagingThroughputDashboard';

export interface ShiftBucketExportRow {
  rangeLabel: string;
  successful: number;
  failed: number;
  total: number;
  successRate: number | null;
  avgDurationMs: number | null;
}

export interface ManifestAuditSnapshot {
  manifestName: string;
  totalDevices: number;
  passedCount: number;
  failedCount: number;
  pendingCount: number;
  completionPct: number;
}

export interface ShiftHandoverReportPayload {
  facilityName: string;
  outgoingSupervisor: string;
  incomingSupervisor: string;
  handoverNotes: string;
  activeBenches: number;
  usbEndpoints: number;
  summary: ShiftThroughputSummary;
  buckets: ShiftBucketExportRow[];
  runs: Array<{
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
  }>;
  manifest?: ManifestAuditSnapshot | null;
}

async function computeReportSha256(payload: ShiftHandoverReportPayload): Promise<string> {
  try {
    const canonical = JSON.stringify({
      facilityName: payload.facilityName,
      shift: payload.summary.shiftLabel,
      windowStartIso: payload.summary.windowStartIso,
      windowEndIso: payload.summary.windowEndIso,
      totals: {
        ok: payload.summary.successfulStagings,
        fail: payload.summary.failedStagings,
        total: payload.summary.totalStagings,
      },
      runIds: payload.runs.map((r) => r.id),
      manifest: payload.manifest ?? null,
    });
    const bytes = new TextEncoder().encode(canonical);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return 'UNAVAILABLE-IN-NON-SECURE-CONTEXT';
  }
}

function fmtShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function truncateText(text: string, maxLen: number): string {
  if (!text) return '';
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

export async function generateShiftHandoverPdf(
  payload: ShiftHandoverReportPayload
): Promise<{ filename: string; digestSha256: string; reportId: string }> {
  const digestSha256 = await computeReportSha256(payload);
  const now = new Date();
  const reportId = `PS-SHIFT-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${digestSha256.slice(0, 6).toUpperCase()}`;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'letter',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 40;
  const contentWidth = pageWidth - marginX * 2;
  let y = 40;

  const drawPageHeader = (continuation = false) => {
    doc.setFillColor(15, 23, 42); // Slate 900
    doc.rect(0, 0, pageWidth, continuation ? 44 : 74, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(continuation ? 11 : 16);
    doc.text(
      continuation
        ? `POWERSTAGE PRO — SHIFT HANDOVER AUDIT (CONT.)`
        : 'POWERSTAGE PRO · SHIFT HANDOVER & STAGING AUDIT',
      marginX,
      continuation ? 27 : 34
    );

    if (!continuation) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(203, 213, 225);
      doc.text(
        `${payload.facilityName || 'PowerStage Central Staging Depot'}  |  ${payload.summary.shiftLabel}`,
        marginX,
        52
      );
      doc.setFont('courier', 'normal');
      doc.setFontSize(8);
      doc.text(`REPORT ID: ${reportId}`, pageWidth - marginX, 34, { align: 'right' });
      doc.text(`GENERATED: ${now.toLocaleString()}`, pageWidth - marginX, 50, { align: 'right' });
      y = 94;
    } else {
      doc.setFont('courier', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(203, 213, 225);
      doc.text(reportId, pageWidth - marginX, 27, { align: 'right' });
      y = 62;
    }
  };

  const ensureSpace = (neededPt: number) => {
    if (y + neededPt > pageHeight - 54) {
      doc.addPage();
      drawPageHeader(true);
    }
  };

  drawPageHeader(false);

  // 1. Shift Audit Metadata & Integrity Strip
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(marginX, y, contentWidth, 46, 6, 6, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text('SHIFT WINDOW (LOCAL)', marginX + 12, y + 16);
  doc.text('WORKSTATIONS / USB', marginX + 195, y + 16);
  doc.text('AUDIT SHA-256 INTEGRITY SEAL', marginX + 320, y + 16);

  doc.setFont('courier', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(truncateText(payload.summary.shiftLabel, 28), marginX + 12, y + 32);
  doc.text(`${payload.activeBenches} bench · ${payload.usbEndpoints} USB`, marginX + 195, y + 32);
  doc.setFontSize(7.5);
  doc.setTextColor(37, 99, 235);
  doc.text(digestSha256.slice(0, 36), marginX + 320, y + 32);

  y += 62;

  // 2. Executive KPI Summary Grid (5 boxes)
  const kpiBoxW = (contentWidth - 24) / 5;
  const kpis = [
    {
      label: 'SUCCESSFUL',
      value: payload.summary.successfulStagings.toLocaleString(),
      color: [22, 163, 74] as [number, number, number],
    },
    {
      label: 'FAILED',
      value: payload.summary.failedStagings.toLocaleString(),
      color: [220, 38, 38] as [number, number, number],
    },
    {
      label: 'FIRST-PASS YIELD',
      value:
        payload.summary.successRatePct !== null
          ? `${payload.summary.successRatePct.toFixed(1)}%`
          : '--',
      color: [37, 99, 235] as [number, number, number],
    },
    {
      label: 'PEAK RUN RATE',
      value: `${payload.summary.peakHourlyThroughput}/hr`,
      color: [15, 23, 42] as [number, number, number],
    },
    {
      label: 'AVG LATENCY',
      value:
        payload.summary.avgDurationMs !== null ? `${payload.summary.avgDurationMs} ms` : '--',
      color: [15, 23, 42] as [number, number, number],
    },
  ];

  kpis.forEach((kpi, idx) => {
    const bx = marginX + idx * (kpiBoxW + 6);
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(bx, y, kpiBoxW, 50, 5, 5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, bx + 8, y + 16);

    doc.setFont('courier', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(kpi.color[0], kpi.color[1], kpi.color[2]);
    doc.text(kpi.value, bx + 8, y + 38);
  });

  y += 66;

  // 3. Warehouse Manifest Progress Summary (if loaded)
  if (payload.manifest && payload.manifest.totalDevices > 0) {
    ensureSpace(70);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`Warehouse Manifest Progress — ${truncateText(payload.manifest.manifestName, 54)}`, marginX, y);
    y += 10;

    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(marginX, y, contentWidth, 42, 5, 5, 'FD');

    const mCols = [
      { l: 'MANIFEST TOTAL', v: payload.manifest.totalDevices.toLocaleString(), x: marginX + 12 },
      { l: 'STAGED (PASS)', v: payload.manifest.passedCount.toLocaleString(), x: marginX + 120 },
      { l: 'FAILED / REWORK', v: payload.manifest.failedCount.toLocaleString(), x: marginX + 228 },
      { l: 'PENDING', v: payload.manifest.pendingCount.toLocaleString(), x: marginX + 340 },
      { l: 'COMPLETION', v: `${payload.manifest.completionPct.toFixed(1)}%`, x: marginX + 440 },
    ];
    mCols.forEach((c) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(c.l, c.x, y + 15);
      doc.setFont('courier', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(c.v, c.x, y + 32);
    });
    y += 58;
  }

  // 4. Time-Interval Throughput Breakdown
  const activeBuckets = payload.buckets.filter((b) => b.total > 0);
  ensureSpace(90);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Shift Throughput by Time Interval', marginX, y);
  y += 12;

  if (activeBuckets.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('No staging run intervals recorded during this shift window.', marginX, y + 10);
    y += 28;
  } else {
    // Table Header
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, y, contentWidth, 20, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('INTERVAL', marginX + 8, y + 13);
    doc.text('SUCCESS', marginX + 185, y + 13, { align: 'right' });
    doc.text('FAILED', marginX + 255, y + 13, { align: 'right' });
    doc.text('TOTAL', marginX + 325, y + 13, { align: 'right' });
    doc.text('PASS RATE', marginX + 415, y + 13, { align: 'right' });
    doc.text('AVG LATENCY', marginX + contentWidth - 8, y + 13, { align: 'right' });
    y += 20;

    activeBuckets.forEach((b, idx) => {
      ensureSpace(20);
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, contentWidth, 18, 'F');
      }
      doc.setFont('courier', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(b.rangeLabel, marginX + 8, y + 12);
      doc.setTextColor(22, 163, 74);
      doc.text(String(b.successful), marginX + 185, y + 12, { align: 'right' });
      doc.setTextColor(b.failed > 0 ? 220 : 100, b.failed > 0 ? 38 : 116, b.failed > 0 ? 38 : 139);
      doc.text(String(b.failed), marginX + 255, y + 12, { align: 'right' });
      doc.setTextColor(15, 23, 42);
      doc.text(String(b.total), marginX + 325, y + 12, { align: 'right' });
      doc.setTextColor(37, 99, 235);
      doc.text(b.successRate !== null ? `${b.successRate.toFixed(1)}%` : '--', marginX + 415, y + 12, {
        align: 'right',
      });
      doc.setTextColor(71, 85, 105);
      doc.text(
        b.avgDurationMs !== null ? `${b.avgDurationMs} ms` : '--',
        marginX + contentWidth - 8,
        y + 12,
        { align: 'right' }
      );
      y += 18;
    });
    y += 16;
  }

  // 5. Failed Staging Exceptions for Incoming Shift Rework
  const failedRuns = payload.runs.filter((r) => r.outcome === 'failed');
  if (failedRuns.length > 0) {
    ensureSpace(80);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(185, 28, 28);
    doc.text(`Failed Staging Runs Requiring Rework (${failedRuns.length})`, marginX, y);
    y += 12;

    doc.setFillColor(254, 242, 242);
    doc.rect(marginX, y, contentWidth, 20, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(153, 27, 27);
    doc.text('TIME', marginX + 8, y + 13);
    doc.text('SERIAL', marginX + 68, y + 13);
    doc.text('MODEL', marginX + 175, y + 13);
    doc.text('TRANSPORT', marginX + 290, y + 13);
    doc.text('DIAGNOSTIC / REASON', marginX + 365, y + 13);
    y += 20;

    failedRuns.slice(0, 25).forEach((r) => {
      ensureSpace(18);
      doc.setFont('courier', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(fmtShortTime(r.recordedAtIso), marginX + 8, y + 12);
      doc.setFont('courier', 'bold');
      doc.text(truncateText(r.deviceSerial, 16), marginX + 68, y + 12);
      doc.setFont('helvetica', 'normal');
      doc.text(truncateText(r.deviceModel, 20), marginX + 175, y + 12);
      doc.setFont('courier', 'normal');
      doc.text(truncateText(r.transport, 12), marginX + 290, y + 12);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(153, 27, 27);
      doc.text(truncateText(r.verificationOutput || 'Staging failed / FRP check required', 32), marginX + 365, y + 12);
      y += 17;
    });
    y += 16;
  }

  // 6. Complete Shift Staging Run Audit Ledger (up to 100 runs)
  ensureSpace(80);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(`Signed Staging Run Ledger (${payload.runs.length} recorded)`, marginX, y);
  y += 12;

  if (payload.runs.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text('No device staging runs recorded in this shift window.', marginX, y + 10);
    y += 26;
  } else {
    const drawLedgerHeader = () => {
      doc.setFillColor(241, 245, 249);
      doc.rect(marginX, y, contentWidth, 20, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.text('TIME', marginX + 6, y + 13);
      doc.text('SERIAL', marginX + 58, y + 13);
      doc.text('MODEL', marginX + 152, y + 13);
      doc.text('TRANSPORT', marginX + 260, y + 13);
      doc.text('OPERATOR', marginX + 332, y + 13);
      doc.text('MS', marginX + 412, y + 13, { align: 'right' });
      doc.text('STATUS', marginX + 462, y + 13, { align: 'right' });
      doc.text('RECEIPT', marginX + contentWidth - 6, y + 13, { align: 'right' });
      y += 20;
    };

    drawLedgerHeader();

    payload.runs.slice(0, 100).forEach((r, idx) => {
      if (y + 18 > pageHeight - 54) {
        doc.addPage();
        drawPageHeader(true);
        drawLedgerHeader();
      }
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, contentWidth, 16, 'F');
      }
      doc.setFont('courier', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(fmtShortTime(r.recordedAtIso), marginX + 6, y + 11);
      doc.setTextColor(15, 23, 42);
      doc.text(truncateText(r.deviceSerial, 15), marginX + 58, y + 11);
      doc.setFont('helvetica', 'normal');
      doc.text(truncateText(r.deviceModel, 19), marginX + 152, y + 11);
      doc.setFont('courier', 'normal');
      doc.text(truncateText(r.transport, 11), marginX + 260, y + 11);
      doc.setFont('helvetica', 'normal');
      doc.text(truncateText(r.operator, 13), marginX + 332, y + 11);
      doc.setFont('courier', 'normal');
      doc.text(r.durationMs > 0 ? String(r.durationMs) : '--', marginX + 412, y + 11, { align: 'right' });
      if (r.outcome === 'success') {
        doc.setTextColor(22, 163, 74);
        doc.text('PASS', marginX + 462, y + 11, { align: 'right' });
      } else {
        doc.setTextColor(220, 38, 38);
        doc.text(r.rawStatus === 'partial' ? 'PARTIAL' : 'FAIL', marginX + 462, y + 11, { align: 'right' });
      }
      doc.setTextColor(100, 116, 139);
      doc.text(
        r.receiptSha256 ? r.receiptSha256.slice(0, 10) : 'SESSION',
        marginX + contentWidth - 6,
        y + 11,
        { align: 'right' }
      );
      y += 16;
    });
    y += 18;
  }

  // 7. Handover Notes & Supervisor Sign-Off Block
  ensureSpace(125);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Shift Handover Notes & Supervisor Sign-Off', marginX, y);
  y += 10;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(marginX, y, contentWidth, 44, 5, 5, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const wrappedNotes = doc.splitTextToSize(
    payload.handoverNotes.trim() ||
      'All bench hubs inspected. Pending rework units (if any) are itemized above for incoming shift triage.',
    contentWidth - 18
  );
  doc.text(wrappedNotes.slice(0, 3), marginX + 10, y + 15);
  y += 58;

  const halfW = (contentWidth - 20) / 2;
  // Outgoing Lead
  doc.setDrawColor(148, 163, 184);
  doc.line(marginX, y + 26, marginX + halfW, y + 26);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Outgoing Shift Supervisor: ${payload.outgoingSupervisor.trim() || '___________________________'}`,
    marginX,
    y + 12
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Signature & Timestamp', marginX, y + 38);

  // Incoming Lead
  const rightX = marginX + halfW + 20;
  doc.line(rightX, y + 26, rightX + halfW, y + 26);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Incoming Shift Supervisor: ${payload.incomingSupervisor.trim() || '___________________________'}`,
    rightX,
    y + 12
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Signature & Timestamp', rightX, y + 38);

  // Footer with page numbers on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`PowerStage Pro · ${reportId} · SHA-256 ${digestSha256.slice(0, 16)}`, marginX, pageHeight - 22);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 22, { align: 'right' });
  }

  const filename = `PowerStage-Shift-Handover-${now.toISOString().slice(0, 10)}.pdf`;
  doc.save(filename);
  return { filename, digestSha256, reportId };
}

export type { ServerStagingRun };
