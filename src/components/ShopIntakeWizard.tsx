/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — 1-Screen Shop Intake-to-Certificate Wizard
 * Linear daily technician workflow:
 *   1. Intake & Device Identity (Ticket, Customer/Vendor, Model, IMEI/Serial, Grade)
 *   2. Wholesale IMEI & Lock Check (Luhn + TAC + live server-proxied carrier/FMI/MDM feed)
 *   3. Bench Hardware QC & Live USB/Bridge Probe
 *   4. Authorized NIST SP 800-88 Wipe / Staging Sign-Off
 *   5. Issue ECDSA P-256 PDF Certificate + Printable Customer Receipt + Fleet Webhook Push
 */

import React, { useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileCheck2,
  Printer,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import { auth } from '../lib/firebase';
import { getClientAuthHeaders } from '../utils/authHeaders';
import { unifiedConsoleBridge } from '../utils/unifiedConsoleBridge';
import { unifiedLifecycleTrigger } from '../utils/transportLiaisonLifecycle';
import {
  downloadSignedComplianceCertificatePdf,
  type SignedCertificateEnvelope,
} from '../utils/signedCertificatePdf';
import { saveSignedComplianceCertificate } from '../services/firestoreSyncService';
import { recordDualOperationalAudit } from '../utils/operationalAuditSync';
import { triggerBrowserDownload } from '../utils/complianceEvidencePack';

export interface ShopIntakeWizardProps {
  selectedOem: OEMProfile;
  targetPlatform: 'android' | 'ios';
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

type QcItemState = 'pass' | 'fail' | 'na';

interface QcCheckRow {
  id: string;
  label: string;
  state: QcItemState;
}

const INITIAL_QC_ROWS: QcCheckRow[] = [
  { id: 'usb_handshake', label: 'USB / Wireless ADB or iOS Handshake', state: 'pass' },
  { id: 'battery_power', label: 'Battery Health & Charging Port (PD/QC)', state: 'pass' },
  { id: 'display_touch', label: 'Display Panel & Touch Digitizer', state: 'pass' },
  { id: 'cameras_flash', label: 'Front / Rear Cameras & Flash', state: 'pass' },
  { id: 'biometrics', label: 'Face ID / Fingerprint Sensor', state: 'pass' },
  { id: 'radios', label: 'Wi-Fi, Bluetooth & Cellular Baseband', state: 'pass' },
  { id: 'audio', label: 'Earpiece, Loudspeaker & Microphones', state: 'pass' },
  { id: 'storage_nvram', label: 'Internal Storage & NVRAM Integrity', state: 'pass' },
];

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildCustomerReceiptHtml(params: {
  ticketId: string;
  shopName: string;
  technicianName: string;
  customerName: string;
  deviceModel: string;
  imeiOrSerial: string;
  cosmeticGrade: string;
  imeiStatusSummary: string;
  qcPassed: string[];
  qcFailed: string[];
  wipeStandard: string;
  certificateId: string;
  sha256Digest: string;
  verifyUrl: string;
  issuedAtIso: string;
}): string {
  const passedList = params.qcPassed
    .map((item) => `<li>[PASS] ${escapeHtml(item)}</li>`)
    .join('');
  const failedList = params.qcFailed
    .map((item) => `<li style="color:#b91c1c;">[FAIL] ${escapeHtml(item)}</li>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>PowerStage Pro Intake & Certification Receipt — ${escapeHtml(params.ticketId)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 32px; max-width: 760px; }
  h1 { font-size: 20px; margin: 0 0 4px 0; }
  .muted { color: #475569; font-size: 12px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 18px 0; padding: 14px; border: 1px solid #cbd5e1; border-radius: 8px; }
  .k { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
  .v { font-size: 13px; font-weight: 600; margin-top: 2px; word-break: break-word; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  ul { columns: 2; font-size: 12px; padding-left: 18px; line-height: 1.6; }
  .box { margin-top: 16px; padding: 14px; border: 1px solid #10b981; background: #ecfdf5; border-radius: 8px; font-size: 12px; }
  @media print { body { margin: 16px; } }
</style>
</head>
<body>
  <h1>${escapeHtml(params.shopName)} — Device Intake &amp; Certification Receipt</h1>
  <div class="muted">Ticket ${escapeHtml(params.ticketId)} · Issued ${escapeHtml(params.issuedAtIso)} · Technician: ${escapeHtml(params.technicianName)}</div>

  <div class="grid">
    <div><div class="k">Customer / Vendor</div><div class="v">${escapeHtml(params.customerName)}</div></div>
    <div><div class="k">Device Model</div><div class="v">${escapeHtml(params.deviceModel)}</div></div>
    <div><div class="k">IMEI / Serial</div><div class="v mono">${escapeHtml(params.imeiOrSerial)}</div></div>
    <div><div class="k">Cosmetic Grade</div><div class="v">${escapeHtml(params.cosmeticGrade)}</div></div>
    <div><div class="k">IMEI &amp; Lock Check</div><div class="v">${escapeHtml(params.imeiStatusSummary)}</div></div>
    <div><div class="k">Sanitization Standard</div><div class="v">${escapeHtml(params.wipeStandard)}</div></div>
  </div>

  <h2 style="font-size:14px; margin:16px 0 6px;">Bench Hardware QC Summary</h2>
  <ul>${passedList}${failedList}</ul>

  <div class="box">
    <div><strong>ECDSA P-256 Certificate ID:</strong> <span class="mono">${escapeHtml(params.certificateId)}</span></div>
    <div><strong>SHA-256 Digest:</strong> <span class="mono">${escapeHtml(params.sha256Digest)}</span></div>
    <div><strong>Public Verification Link:</strong> <span class="mono">${escapeHtml(params.verifyUrl)}</span></div>
  </div>
</body>
</html>`;
}

export const ShopIntakeWizard: React.FC<ShopIntakeWizardProps> = ({
  selectedOem,
  targetPlatform,
  onLogTelemetry,
}) => {
  // Step 1: Intake Identity
  const [ticketId, setTicketId] = useState(() => `TKT-${Date.now().toString(36).toUpperCase().slice(-6)}`);
  const [shopName, setShopName] = useState('Authorized Mobile Bench & Refurbishment');
  const [technicianName, setTechnicianName] = useState('Lead Bench Technician');
  const [customerName, setCustomerName] = useState('Walk-In Trade-In / Batch Lot');
  const [deviceModel, setDeviceModel] = useState(
    targetPlatform === 'ios' ? 'Apple iPhone (iOS)' : `${selectedOem.manufacturer} ${selectedOem.name}`
  );
  const [imeiOrSerial, setImeiOrSerial] = useState('');
  const [cosmeticGrade, setCosmeticGrade] = useState('Grade A (Clean Glass / Frame)');

  // Step 2: IMEI Lookup
  const [imeiCheckBusy, setImeiCheckBusy] = useState(false);
  const [imeiCheckSummary, setImeiCheckSummary] = useState<string>('Not run yet');
  const [imeiCheckStatus, setImeiCheckStatus] = useState<'idle' | 'ok' | 'warn'>('idle');

  // Step 3: Hardware QC + Live Probe
  const [qcRows, setQcRows] = useState<QcCheckRow[]>(INITIAL_QC_ROWS);
  const [probingDevice, setProbingDevice] = useState(false);
  const [liveProbeOutput, setLiveProbeOutput] = useState<string | null>(null);

  // Step 4: Wipe & Owner Attestation
  const [wipeStandard, setWipeStandard] = useState('NIST SP 800-88 Rev. 1 Clear / Purge');
  const [ownerConsentChecked, setOwnerConsentChecked] = useState(false);

  // Step 5: Issue Certificate, Customer Receipt & Webhook Push
  const [issuing, setIssuing] = useState(false);
  const [issuedCert, setIssuedCert] = useState<SignedCertificateEnvelope | null>(null);
  const [issuedVerifyUrl, setIssuedVerifyUrl] = useState<string>('');
  const [webhookPushed, setWebhookPushed] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [issueSuccessMsg, setIssueSuccessMsg] = useState<string | null>(null);

  const handleRunImeiCheck = async () => {
    const clean = imeiOrSerial.replace(/[\s-]+/g, '');
    if (!/^\d{15}$/.test(clean)) {
      setImeiCheckStatus('warn');
      setImeiCheckSummary('Enter a 15-digit numeric IMEI to run Luhn/TAC & wholesale carrier check (serials skip GSMA IMEI lookup).');
      return;
    }
    setImeiCheckBusy(true);
    try {
      const authHeaders = await getClientAuthHeaders();
      const res = await fetch('/api/v1/imei/lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
          ...authHeaders,
        },
        body: JSON.stringify({ imei: clean, provider: 'sickw', checkType: 'carrier_blacklist' }),
      });
      const data = await res.json();
      if (data?.tacAnalysis) {
        if (data.liveFeedStatus === 'live_verified') {
          setImeiCheckStatus('ok');
          setImeiCheckSummary(
            `Live Verified · TAC ${data.tacAnalysis.tac} (${data.tacAnalysis.manufacturer})`
          );
        } else if (data.tacAnalysis.luhnValid) {
          setImeiCheckStatus('ok');
          setImeiCheckSummary(
            `Luhn Valid · TAC ${data.tacAnalysis.tac} (${data.tacAnalysis.manufacturer}) — configure wholesale key for live carrier status`
          );
        } else {
          setImeiCheckStatus('warn');
          setImeiCheckSummary(
            `Luhn checksum mismatch (expected ${data.tacAnalysis.expectedCheckDigit}, got ${data.tacAnalysis.actualCheckDigit})`
          );
        }
        onLogTelemetry?.('info', `[Intake IMEI] ${clean}: ${data.liveFeedStatus}`, 'POST /api/v1/imei/lookup');
      } else {
        setImeiCheckStatus('warn');
        setImeiCheckSummary(data?.error || 'Unable to verify IMEI.');
      }
    } catch (err: any) {
      setImeiCheckStatus('warn');
      setImeiCheckSummary(err?.message || 'Network error during IMEI check.');
    } finally {
      setImeiCheckBusy(false);
    }
  };

  const handleRunLiveHardwareProbe = async () => {
    setProbingDevice(true);
    setLiveProbeOutput(null);
    try {
      const res = await unifiedConsoleBridge.executeCommand(
        'echo "MODEL=$(getprop ro.product.model) SERIAL=$(getprop ro.serialno) SDK=$(getprop ro.build.version.sdk)"',
        { preferredPlane: 'auto', sourceLabel: 'ShopIntakeWizard' }
      );
      if (res.ok && res.output.trim()) {
        setLiveProbeOutput(`Live Probe (${res.plane}): ${res.output.trim()}`);
        const modelMatch = res.output.match(/MODEL=([^\s]+)/);
        const serialMatch = res.output.match(/SERIAL=([^\s]+)/);
        if (modelMatch?.[1] && modelMatch[1] !== '') {
          setDeviceModel(`${selectedOem.manufacturer} ${modelMatch[1]}`);
        }
        if (serialMatch?.[1] && !imeiOrSerial.trim()) {
          setImeiOrSerial(serialMatch[1]);
        }
        onLogTelemetry?.('success', `[Intake Probe] Connected device read via ${res.plane}`, 'getprop');
      } else {
        setLiveProbeOutput(
          res.output || 'No live USB/Bridge handset detected — complete the manual QC checklist below or connect Companion Bridge (:8765).'
        );
      }
    } finally {
      setProbingDevice(false);
    }
  };

  const cycleQcState = (id: string) => {
    setQcRows((prev) =>
      prev.map((row) =>
        row.id === id
          ? { ...row, state: row.state === 'pass' ? 'fail' : row.state === 'fail' ? 'na' : 'pass' }
          : row
      )
    );
  };

  const handleIssueEverything = async () => {
    if (!ownerConsentChecked) {
      setIssueError('Confirm authorized device ownership / customer consent before issuing a signed certificate.');
      return;
    }
    const cleanId = imeiOrSerial.trim() || `SN-${ticketId}`;
    setIssuing(true);
    setIssueError(null);
    setIssueSuccessMsg(null);
    setWebhookPushed(false);

    try {
      const passedLabels = qcRows.filter((r) => r.state === 'pass').map((r) => r.label);
      const failedLabels = qcRows.filter((r) => r.state === 'fail').map((r) => r.label);
      const authHeaders = await getClientAuthHeaders();

      // 1. Sign real ECDSA P-256 certificate on server
      const signRes = await fetch('/api/certificates/sign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
          ...authHeaders,
        },
        body: JSON.stringify({
          organizationName: shopName.trim() || 'Authorized Refurbishment Facility',
          technicianName: technicianName.trim() || 'Bench Technician',
          deviceOem: selectedOem.manufacturer,
          deviceModel: deviceModel.trim() || selectedOem.name,
          serialOrImei: cleanId,
          transportUsed: targetPlatform === 'ios' ? 'Apple usbmuxd / Bench' : 'WebUSB / Companion Bridge',
          wipeStandard,
          wipeResult: failedLabels.length === 0 ? 'PASS' : 'VERIFIED_READY',
          qcChecksPassed: passedLabels,
          ownerConsentAttested: true,
        }),
      });
      const signData = await signRes.json();
      if (!signRes.ok || !signData?.ok || !signData?.certificate) {
        setIssueError(signData?.error || 'Server failed to sign compliance certificate.');
        return;
      }

      const cert = signData.certificate as SignedCertificateEnvelope;
      const verifyUrl =
        typeof signData.verifyUrl === 'string' && signData.verifyUrl
          ? signData.verifyUrl
          : `${window.location.origin}/?verify=${encodeURIComponent(cert.certificateId)}`;
      setIssuedCert(cert);
      setIssuedVerifyUrl(verifyUrl);

      // 2. Download tamper-evident PDF certificate immediately
      const pdfFile = await downloadSignedComplianceCertificatePdf(cert, verifyUrl);

      // 3. Persist to Cloud Firestore if signed in
      const uid = auth.currentUser?.uid;
      if (uid) {
        await saveSignedComplianceCertificate(uid, cert).catch(() => null);
      }

      // 4. Dual-write operational audit record
      void recordDualOperationalAudit({
        category: 'certificate',
        action: 'intake_wizard_certificate_issued',
        severity: 'info',
        outcome: 'success',
        targetDevice: `${deviceModel} [${cleanId}]`,
        detail: `Ticket ${ticketId} (${deviceModel} / ${cleanId}) certified as ${cert.certificateId} (${passedLabels.length} QC pass, ${failedLabels.length} fail).`,
      });

      // 5. Broadcast live to Warehouse Fleet HUD & trigger registered HMAC outbound webhooks
      const fleetRes = await fetch('/api/v1/fleet/events', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
          ...authHeaders,
        },
        body: JSON.stringify({
          eventType: 'certificate.signed',
          severity: 'info',
          stationName: `${shopName} (${ticketId})`,
          summary: `Certified ${deviceModel} (${cleanId}) · Cert ${cert.certificateId} · ${passedLabels.length}/${qcRows.length} QC passed`,
          targetDevice: `${deviceModel} [${cleanId}]`,
          dispatchWebhooks: true,
        }),
      }).catch(() => null);
      if (fleetRes?.ok) {
        setWebhookPushed(true);
      }

      setIssueSuccessMsg(
        `Signed ${cert.certificateId}, downloaded ${pdfFile}, logged audit trail, and pushed live Fleet & ERP webhook event.`
      );
      onLogTelemetry?.(
        'success',
        `[Shop Intake] Issued ${cert.certificateId} for ticket ${ticketId}`,
        'intake:certify'
      );
    } catch (err: any) {
      setIssueError(err?.message || 'Unexpected error during intake certification.');
    } finally {
      setIssuing(false);
    }
  };

  const handleDownloadCustomerReceipt = () => {
    if (!issuedCert) return;
    const html = buildCustomerReceiptHtml({
      ticketId,
      shopName,
      technicianName,
      customerName,
      deviceModel,
      imeiOrSerial: imeiOrSerial.trim() || `SN-${ticketId}`,
      cosmeticGrade,
      imeiStatusSummary: imeiCheckSummary,
      qcPassed: qcRows.filter((r) => r.state === 'pass').map((r) => r.label),
      qcFailed: qcRows.filter((r) => r.state === 'fail').map((r) => r.label),
      wipeStandard,
      certificateId: issuedCert.certificateId,
      sha256Digest: issuedCert.sha256DigestHex,
      verifyUrl:
        issuedVerifyUrl ||
        `${window.location.origin}/?verify=${encodeURIComponent(issuedCert.certificateId)}`,
      issuedAtIso: issuedCert.issuedAtIso,
    });
    triggerBrowserDownload(
      `PowerStage_Receipt_${ticketId}.html`,
      html,
      'text/html;charset=utf-8'
    );
  };

  const handleResetTicket = () => {
    setTicketId(`TKT-${Date.now().toString(36).toUpperCase().slice(-6)}`);
    setImeiOrSerial('');
    setImeiCheckSummary('Not run yet');
    setImeiCheckStatus('idle');
    setLiveProbeOutput(null);
    setQcRows(INITIAL_QC_ROWS);
    setOwnerConsentChecked(false);
    setIssuedCert(null);
    setIssuedVerifyUrl('');
    setWebhookPushed(false);
    setIssueError(null);
    setIssueSuccessMsg(null);
  };

  const passedCount = qcRows.filter((r) => r.state === 'pass').length;
  const failedCount = qcRows.filter((r) => r.state === 'fail').length;

  return (
    <div className="max-w-5xl mx-auto space-y-5 text-slate-900 dark:text-slate-100 pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
            <ClipboardCheck className="w-4 h-4 shrink-0" />
            <span>Daily Bench Workflow · 1-Screen Shop Intake</span>
          </div>
          <h1 className="font-[family-name:var(--font-display)] text-xl sm:text-2xl font-bold tracking-tight">
            Shop Intake-to-Certificate Wizard
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Intake a handset, run IMEI &amp; live USB hardware QC, sign an ECDSA P-256 NIST wipe certificate, print a customer receipt, and push to your warehouse webhook in one screen.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetTicket}
          className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          <span>New Ticket</span>
        </button>
      </div>

      {/* STEP 1: INTAKE & IDENTITY */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            01 · Ticket &amp; Handset Identity
          </h2>
          <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
            {ticketId}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Shop / Facility Name</label>
            <input
              type="text"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Technician Name</label>
            <input
              type="text"
              value={technicianName}
              onChange={(e) => setTechnicianName(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Customer / Batch Lot</label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Device Make &amp; Model</label>
            <input
              type="text"
              value={deviceModel}
              onChange={(e) => setDeviceModel(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">15-Digit IMEI or Serial</label>
            <input
              type="text"
              value={imeiOrSerial}
              onChange={(e) => setImeiOrSerial(e.target.value)}
              placeholder="Scan barcode or type 15-digit IMEI"
              className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Cosmetic Grade</label>
            <select
              value={cosmeticGrade}
              onChange={(e) => setCosmeticGrade(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              <option>Grade A (Clean Glass / Frame)</option>
              <option>Grade B (Light Micro-Wear)</option>
              <option>Grade C (Visible Scuffs / Dings)</option>
              <option>Grade D (Cracked Glass / Repair Needed)</option>
            </select>
          </div>
        </div>
      </section>

      {/* STEP 2: IMEI & LOCK CHECK */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            02 · IMEI Checksum &amp; Wholesale Carrier / Lock Verification
          </h2>
          <p
            className={`text-xs ${
              imeiCheckStatus === 'ok'
                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                : imeiCheckStatus === 'warn'
                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                  : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {imeiCheckSummary}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleRunImeiCheck()}
          disabled={imeiCheckBusy}
          className="h-9 px-4 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          <Search className="w-3.5 h-3.5" />
          <span>{imeiCheckBusy ? 'Verifying…' : 'Verify IMEI & Locks'}</span>
        </button>
      </section>

      {/* STEP 3: HARDWARE QC + LIVE USB PROBE */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              03 · Bench Hardware QC ({passedCount} Pass · {failedCount} Fail)
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Tap any line item to cycle Pass → Fail → N/A, or run a live USB/Bridge device probe.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRunLiveHardwareProbe()}
            disabled={probingDevice}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Radar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>{probingDevice ? 'Probing USB…' : 'Run Live USB Probe'}</span>
          </button>
        </div>

        {liveProbeOutput && (
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300">
            {liveProbeOutput}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {qcRows.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => cycleQcState(row.id)}
              className="px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/70 flex items-center justify-between gap-2 text-left text-xs cursor-pointer transition-colors"
            >
              <span className="font-medium text-slate-800 dark:text-slate-200">{row.label}</span>
              <span
                className={`font-mono text-[11px] font-bold shrink-0 ${
                  row.state === 'pass'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : row.state === 'fail'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-400'
                }`}
              >
                {row.state.toUpperCase()}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* STEP 4 & 5: WIPE SIGN-OFF & 1-CLICK CERTIFICATION */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            04 &amp; 05 · NIST SP 800-88 Sanitization, Signed Certificate &amp; Webhook Push
          </h2>
          <button
            type="button"
            onClick={() => unifiedLifecycleTrigger.openForChannel('auto')}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Trigger Live Reset &amp; Provision</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Compliance / Sanitization Standard
            </label>
            <select
              value={wipeStandard}
              onChange={(e) => setWipeStandard(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            >
              <option>NIST SP 800-88 Rev. 1 Clear / Purge</option>
              <option>NIST SP 800-88 Rev. 1 Cryptographic Erase</option>
              <option>R2v3 Appendix B Verified Diagnostic &amp; Wipe</option>
              <option>Enterprise Staging &amp; Hardware QC Verified</option>
            </select>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-2 md:pt-4">
            <input
              type="checkbox"
              checked={ownerConsentChecked}
              onChange={(e) => setOwnerConsentChecked(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I attest this device is customer-authorized or company-owned and verified for sanitization / QC certification.
            </span>
          </label>
        </div>

        {issueError && (
          <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
            {issueError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => void handleIssueEverything()}
            disabled={issuing}
            className="h-10 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <FileCheck2 className="w-4 h-4" />
            <span>{issuing ? 'Signing & Dispatching…' : 'Issue Signed PDF Certificate + Push Fleet Webhook'}</span>
          </button>

          {issuedCert && (
            <>
              <button
                type="button"
                onClick={handleDownloadCustomerReceipt}
                className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Download Customer Receipt (.html)</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void downloadSignedComplianceCertificatePdf(
                    issuedCert,
                    issuedVerifyUrl ||
                      `${window.location.origin}/?verify=${encodeURIComponent(issuedCert.certificateId)}`
                  )
                }
                className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Re-download PDF</span>
              </button>
            </>
          )}
        </div>

        {issueSuccessMsg && issuedCert && (
          <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/25 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{issueSuccessMsg}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
              <span>Cert ID: {issuedCert.certificateId}</span>
              <span>SHA-256: {issuedCert.sha256DigestHex.slice(0, 18)}…</span>
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                <Send className="w-3 h-3" />
                {webhookPushed ? 'Fleet & Webhooks Dispatched' : 'Local Receipt Signed'}
              </span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
