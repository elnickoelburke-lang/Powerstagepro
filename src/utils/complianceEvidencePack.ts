/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — 1-Click Compliance Evidence Pack Generator
 * Bundles an ECDSA P-256 signed compliance certificate, public verification key JWK,
 * zero-PII QR verification link, linked SHA-256 audit chain events, and hardware QA
 * sign-offs into a tamper-evident JSON pack and printable HTML audit dossier.
 */

import QRCode from 'qrcode';
import type { SignedCertificateEnvelope } from './signedCertificatePdf';
import type { CloudOperationalAuditEventRecord } from '../services/firestoreSyncService';

export interface ComplianceEvidenceQaItem {
  oem: string;
  model: string;
  transport: string;
  signedOffBy: string;
  signedOffAtIso: string;
  passedChecks: string[];
  notes?: string;
}

export interface ComplianceEvidencePack {
  packVersion: '1.0';
  packId: string;
  generatedAtIso: string;
  verifyUrl: string;
  certificate: SignedCertificateEnvelope;
  signingAuthorityPublicKeyJwk: JsonWebKey | null;
  auditEventsCount: number;
  auditEvents: CloudOperationalAuditEventRecord[];
  hardwareQaSignoffs: ComplianceEvidenceQaItem[];
  manifestSha256Hex: string;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function computeSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function buildComplianceEvidencePack(params: {
  certificate: SignedCertificateEnvelope;
  verifyUrl: string;
  signingAuthorityPublicKeyJwk?: JsonWebKey | null;
  auditEvents?: CloudOperationalAuditEventRecord[];
  hardwareQaSignoffs?: ComplianceEvidenceQaItem[];
}): Promise<ComplianceEvidencePack> {
  const generatedAtIso = new Date().toISOString();
  const packId = `PS-PACK-${params.certificate.certificateId}`;
  const auditEvents = (params.auditEvents || []).slice(0, 50);
  const hardwareQaSignoffs = (params.hardwareQaSignoffs || []).slice(0, 20);

  const canonicalBody = JSON.stringify({
    packVersion: '1.0',
    packId,
    generatedAtIso,
    verifyUrl: params.verifyUrl,
    certificate: params.certificate,
    signingAuthorityPublicKeyJwk: params.signingAuthorityPublicKeyJwk ?? null,
    auditEventsCount: auditEvents.length,
    auditEvents,
    hardwareQaSignoffs,
  });

  const manifestSha256Hex = await computeSha256Hex(canonicalBody);

  return {
    packVersion: '1.0',
    packId,
    generatedAtIso,
    verifyUrl: params.verifyUrl,
    certificate: params.certificate,
    signingAuthorityPublicKeyJwk: params.signingAuthorityPublicKeyJwk ?? null,
    auditEventsCount: auditEvents.length,
    auditEvents,
    hardwareQaSignoffs,
    manifestSha256Hex,
  };
}

export async function renderComplianceEvidenceDossierHtml(
  pack: ComplianceEvidencePack
): Promise<string> {
  let qrSvg = '';
  try {
    qrSvg = await QRCode.toString(pack.verifyUrl, {
      type: 'svg',
      width: 152,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
  } catch {
    qrSvg = '';
  }

  const p = pack.certificate.payload;
  const auditRows = pack.auditEvents
    .slice(0, 20)
    .map(
      (evt) => `
      <tr>
        <td>${escapeHtml(new Date(evt.timestampIso).toLocaleString())}</td>
        <td><code>${escapeHtml(evt.category)}</code></td>
        <td>${escapeHtml(evt.action)}</td>
        <td>${escapeHtml(evt.outcome.toUpperCase())}</td>
        <td>${escapeHtml(evt.detail)}</td>
      </tr>`
    )
    .join('');

  const qaRows = pack.hardwareQaSignoffs
    .slice(0, 10)
    .map(
      (qa) => `
      <tr>
        <td>${escapeHtml(qa.oem)} ${escapeHtml(qa.model)}</td>
        <td>${escapeHtml(qa.transport)}</td>
        <td>${escapeHtml(qa.passedChecks.length)} checks</td>
        <td>${escapeHtml(qa.signedOffBy)}</td>
        <td>${escapeHtml(new Date(qa.signedOffAtIso).toLocaleDateString())}</td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Compliance Evidence Pack — ${escapeHtml(pack.certificate.certificateId)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; background: #ffffff; margin: 0; padding: 32px; line-height: 1.5; }
    .container { max-width: 920px; margin: 0 auto; }
    header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; border-bottom: 2px solid #0f172a; padding-bottom: 20px; margin-bottom: 24px; }
    h1 { font-size: 22px; margin: 0 0 6px; }
    h2 { font-size: 15px; margin: 26px 0 10px; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; }
    .meta { font-size: 12px; color: #475569; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 16px 0; }
    .cell { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }
    .label { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
    .val { font-size: 13px; font-weight: 600; margin-top: 2px; word-break: break-word; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; word-break: break-all; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { font-size: 11px; color: #475569; background: #f8fafc; }
    .qr-box { text-align: center; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px; }
    footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid #cbd5e1; font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <div class="meta">PowerStage Pro · Tamper-Evident Compliance Evidence Pack</div>
        <h1>Certificate ${escapeHtml(pack.certificate.certificateId)}</h1>
        <div class="meta">Generated ${escapeHtml(new Date(pack.generatedAtIso).toUTCString())} · Key ID ${escapeHtml(pack.certificate.kid)}</div>
      </div>
      <div class="qr-box">
        ${qrSvg}
        <div class="meta" style="margin-top:4px;">Scan to Verify Live</div>
      </div>
    </header>

    <div class="grid">
      <div class="cell"><div class="label">Organization</div><div class="val">${escapeHtml(p.organization)}</div></div>
      <div class="cell"><div class="label">Authorized Technician</div><div class="val">${escapeHtml(p.technician)}</div></div>
      <div class="cell"><div class="label">Hardware Device</div><div class="val">${escapeHtml(p.deviceOem)} ${escapeHtml(p.deviceModel)} (${escapeHtml(p.platform.toUpperCase())})</div></div>
      <div class="cell"><div class="label">Serial / IMEI</div><div class="val"><code>${escapeHtml(p.serialOrImei)}</code></div></div>
      <div class="cell"><div class="label">Sanitization Standard</div><div class="val">${escapeHtml(p.wipeStandard)}</div></div>
      <div class="cell"><div class="label">Verification Result</div><div class="val">${escapeHtml(p.wipeResult)} (${escapeHtml(p.qcChecksPassed.length)} QC checks)</div></div>
    </div>

    <h2>Cryptographic Integrity Seals</h2>
    <div class="cell">
      <div class="label">Certificate SHA-256 Digest</div>
      <div><code>${escapeHtml(pack.certificate.sha256DigestHex)}</code></div>
      <div class="label" style="margin-top:8px;">ECDSA P-256 Signature (Base64URL)</div>
      <div><code>${escapeHtml(pack.certificate.signatureBase64Url)}</code></div>
      <div class="label" style="margin-top:8px;">Evidence Pack Manifest SHA-256</div>
      <div><code>${escapeHtml(pack.manifestSha256Hex)}</code></div>
      <div class="label" style="margin-top:8px;">Live Verification URL</div>
      <div><code>${escapeHtml(pack.verifyUrl)}</code></div>
    </div>

    <h2>Linked Operational Audit Chain (${pack.auditEvents.length})</h2>
    <table>
      <thead><tr><th>Timestamp</th><th>Category</th><th>Action</th><th>Outcome</th><th>Detail</th></tr></thead>
      <tbody>${auditRows || '<tr><td colspan="5">No operational audit events bundled.</td></tr>'}</tbody>
    </table>

    <h2>Hardware Bench QA Sign-Offs (${pack.hardwareQaSignoffs.length})</h2>
    <table>
      <thead><tr><th>Hardware Model</th><th>Transport</th><th>Checks</th><th>Signed Off By</th><th>Date</th></tr></thead>
      <tbody>${qaRows || '<tr><td colspan="5">No hardware QA sign-off entries bundled.</td></tr>'}</tbody>
    </table>

    <footer>
      Compliance Scope: ${escapeHtml(p.complianceScope)}
    </footer>
  </div>
</body>
</html>`;
}

export function triggerBrowserDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
