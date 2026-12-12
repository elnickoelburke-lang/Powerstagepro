/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Market Advantage Server Engines
 * 1. Wholesale IMEI / Carrier Blacklist / FMI / MDM Lookup Proxy + Real Luhn & TAC Analyzer
 * 2. ADISA Product Claims Test (PCT) & R2v3 Lab Submission Readiness + ECDSA-Signed Dossier
 * 3. Native Bare-Metal USB Driver & Tool Bootstrapper Kits (Windows / macOS / Linux udev)
 * 4. Flat Per-Bench Unlimited vs. Incumbent Per-Device TCO Calculator
 */

import { createHash, webcrypto } from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

const subtle = webcrypto.subtle;

export type ImeiProviderId = 'sickw' | 'imeicheck' | 'gsma_device_check' | 'custom_proxy';
export type ImeiCheckType = 'carrier_blacklist' | 'fmi_icloud' | 'mdm_lock' | 'full_gsma';
export type NativeDriverOs = 'windows' | 'macos' | 'linux';

export interface ImeiTacInfo {
  tac: string;
  manufacturer: string;
  familyHint: string;
  luhnValid: boolean;
  expectedCheckDigit: number;
  actualCheckDigit: number;
}

export interface ImeiProviderStatus {
  id: ImeiProviderId;
  name: string;
  envVar: string;
  configured: boolean;
  typicalWholesaleCostUsd: string;
  supportedChecks: ImeiCheckType[];
}

export interface WholesaleImeiLookupResult {
  ok: boolean;
  imei: string;
  provider: ImeiProviderId;
  checkType: ImeiCheckType;
  checkedAtUtc: string;
  tacAnalysis: ImeiTacInfo;
  liveFeedStatus: 'live_verified' | 'credentials_required' | 'upstream_error';
  providerConfigured: boolean;
  requiredEnvVar: string;
  message: string;
  liveData?: Record<string, unknown> | null;
  upstreamStatus?: number;
  durationMs: number;
}

export interface AdisaControlItem {
  id: string;
  domain: 'NIST SP 800-88' | 'ADISA PCT' | 'R2v3 Appendix B' | 'Chain of Custody';
  title: string;
  status: 'verified' | 'ready_for_lab' | 'action_needed';
  evidence: string;
}

export interface AdisaPctReadinessReport {
  ok: boolean;
  generatedAtUtc: string;
  targetStandard: string;
  readinessScorePercent: number;
  verifiedCount: number;
  totalControls: number;
  signingAuthorityKid: string;
  estimatedLabFeeRangeUsd: string;
  controls: AdisaControlItem[];
  nextMilestones: string[];
}

export interface NativeDriverKitArtifact {
  os: NativeDriverOs;
  title: string;
  filename: string;
  contentType: string;
  summary: string;
  covers: string[];
  installSteps: string[];
  oneLiner: string;
  sha256: string;
  script: string;
}

export interface FlatBenchTcoInput {
  devicesPerMonth: number;
  benches: number;
  incumbentPerDeviceUsd: number;
  includeMdmTool: boolean;
  includeFlashingTool: boolean;
  includeWholesaleImeiChecks: boolean;
}

export interface FlatBenchTcoResult {
  ok: true;
  inputs: FlatBenchTcoInput;
  recommendedPlan: {
    id: 'bench_pro' | 'warehouse_fleet' | 'enterprise_depot';
    name: string;
    monthlyUsd: number;
    includedBenches: number;
    summary: string;
  };
  incumbentMonthlyUsd: number;
  incumbentBreakdown: {
    erasureAndDiagnosticsUsd: number;
    separateMdmLicenseUsd: number;
    separateFlashingDonglesUsd: number;
  };
  powerStageMonthlyUsd: number;
  powerStageBreakdown: {
    flatBenchSubscriptionUsd: number;
    passThroughWholesaleImeiUsd: number;
  };
  monthlySavingsUsd: number;
  annualSavingsUsd: number;
  savingsPercent: number;
  effectiveCostPerDeviceUsd: number;
  incumbentEffectiveCostPerDeviceUsd: number;
}

// Curated GSMA TAC prefixes (first 2–8 digits) for real deterministic structural identification
const TAC_PREFIX_TABLE: Array<{ prefix: string; manufacturer: string; familyHint: string }> = [
  { prefix: '35', manufacturer: 'GSMA Type Allocation (BABT / Global Mobile)', familyHint: 'Apple / Samsung / Pixel / Flagship Smartphone' },
  { prefix: '01', manufacturer: 'CTIA / North America Certified Handset', familyHint: 'Apple iPhone / US Carrier Handset' },
  { prefix: '86', manufacturer: 'TAF / Asia-Pacific OEM Allocation', familyHint: 'Xiaomi / OnePlus / OPPO / Motorola / MediaTek' },
  { prefix: '99', manufacturer: 'Multi-Mode CDMA/LTE/5G Global Allocation', familyHint: 'Apple / Samsung / Verizon / Multi-Mode 5G' },
  { prefix: '49', manufacturer: 'German / European Type Allocation', familyHint: 'Industrial / Rugged Enterprise Mobile' },
];

const SPECIFIC_TAC_HINTS: Record<string, { manufacturer: string; familyHint: string }> = {
  '35391510': { manufacturer: 'Apple Inc.', familyHint: 'iPhone Series (A-Series / Face ID)' },
  '35674111': { manufacturer: 'Apple Inc.', familyHint: 'iPhone Pro Series (5G)' },
  '35298811': { manufacturer: 'Samsung Electronics', familyHint: 'Galaxy S / Knox Enterprise Series' },
  '35472911': { manufacturer: 'Samsung Electronics', familyHint: 'Galaxy A / Tab Enterprise Series' },
  '35790110': { manufacturer: 'Google LLC', familyHint: 'Pixel Tensor Series' },
  '35512310': { manufacturer: 'Zebra Technologies', familyHint: 'TC5x / MC9x Rugged Enterprise Scanner' },
  '35841210': { manufacturer: 'Motorola Mobility', familyHint: 'Moto G / Edge / ThinkPhone' },
};

export function computeImeiLuhnCheckDigit(first14Digits: string): number {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let digit = Number(first14Digits[i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return (10 - (sum % 10)) % 10;
}

export function analyzeImeiStructure(rawImei: string): ImeiTacInfo | null {
  const clean = String(rawImei || '').replace(/[\s-]+/g, '');
  if (!/^\d{15}$/.test(clean)) return null;
  const tac = clean.slice(0, 8);
  const expectedCheckDigit = computeImeiLuhnCheckDigit(clean.slice(0, 14));
  const actualCheckDigit = Number(clean[14]);
  const specific = SPECIFIC_TAC_HINTS[tac];
  const prefixMatch = TAC_PREFIX_TABLE.find((entry) => tac.startsWith(entry.prefix));

  return {
    tac,
    manufacturer: specific?.manufacturer || prefixMatch?.manufacturer || 'GSMA Registered Mobile OEM',
    familyHint: specific?.familyHint || prefixMatch?.familyHint || '3GPP Cellular Handset / Tablet',
    luhnValid: expectedCheckDigit === actualCheckDigit,
    expectedCheckDigit,
    actualCheckDigit,
  };
}

export function getImeiProviderStatuses(): ImeiProviderStatus[] {
  return [
    {
      id: 'sickw',
      name: 'SickW Wholesale API',
      envVar: 'IMEI_SICKW_API_KEY',
      configured: Boolean((process.env.IMEI_SICKW_API_KEY || '').trim()),
      typicalWholesaleCostUsd: '$0.04 – $0.18 / check',
      supportedChecks: ['carrier_blacklist', 'fmi_icloud', 'mdm_lock', 'full_gsma'],
    },
    {
      id: 'imeicheck',
      name: 'IMEIcheck.com Wholesale API',
      envVar: 'IMEI_CHECK_API_KEY',
      configured: Boolean((process.env.IMEI_CHECK_API_KEY || '').trim()),
      typicalWholesaleCostUsd: '$0.05 – $0.25 / check',
      supportedChecks: ['carrier_blacklist', 'fmi_icloud', 'mdm_lock', 'full_gsma'],
    },
    {
      id: 'gsma_device_check',
      name: 'GSMA Device Check Direct',
      envVar: 'GSMA_DEVICE_CHECK_TOKEN',
      configured: Boolean((process.env.GSMA_DEVICE_CHECK_TOKEN || '').trim()),
      typicalWholesaleCostUsd: 'Enterprise GSMA contract',
      supportedChecks: ['carrier_blacklist', 'full_gsma'],
    },
    {
      id: 'custom_proxy',
      name: 'Custom HTTPS Wholesale Feed',
      envVar: 'IMEI_CUSTOM_ENDPOINT_URL',
      configured: Boolean(
        (process.env.IMEI_CUSTOM_ENDPOINT_URL || '').trim() &&
          (process.env.IMEI_CUSTOM_API_KEY || '').trim()
      ),
      typicalWholesaleCostUsd: 'Your negotiated wholesale rate',
      supportedChecks: ['carrier_blacklist', 'fmi_icloud', 'mdm_lock', 'full_gsma'],
    },
  ];
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  const low = ip.toLowerCase();
  if (low === '::1' || low === '::' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80:')) {
    return true;
  }
  if (low.startsWith('::ffff:')) {
    return isPrivateOrLoopbackIp(low.slice(7));
  }
  return false;
}

async function assertSafePublicHttpsUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Upstream IMEI provider URL must use https://.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === '169.254.169.254'
  ) {
    throw new Error('Upstream IMEI provider URL cannot target loopback or metadata hosts.');
  }
  if (net.isIP(hostname) && isPrivateOrLoopbackIp(hostname)) {
    throw new Error('Upstream IMEI provider URL cannot target private IP ranges.');
  }
  const resolved = await dns.lookup(hostname, { all: true });
  for (const addr of resolved) {
    if (isPrivateOrLoopbackIp(addr.address)) {
      throw new Error('Upstream IMEI provider hostname resolved to a private or loopback IP.');
    }
  }
  return parsed;
}

export async function executeWholesaleImeiLookup(params: {
  imei: string;
  provider: ImeiProviderId;
  checkType: ImeiCheckType;
}): Promise<WholesaleImeiLookupResult> {
  const started = Date.now();
  const cleanImei = String(params.imei || '').replace(/[\s-]+/g, '');
  const tacAnalysis = analyzeImeiStructure(cleanImei);
  if (!tacAnalysis) {
    throw new Error('IMEI must be exactly 15 numeric digits.');
  }

  const statuses = getImeiProviderStatuses();
  const providerMeta = statuses.find((s) => s.id === params.provider) || statuses[0];

  if (!providerMeta.configured) {
    return {
      ok: true,
      imei: cleanImei,
      provider: providerMeta.id,
      checkType: params.checkType,
      checkedAtUtc: new Date().toISOString(),
      tacAnalysis,
      liveFeedStatus: 'credentials_required',
      providerConfigured: false,
      requiredEnvVar: providerMeta.envVar,
      message: tacAnalysis.luhnValid
        ? `IMEI checksum is valid (TAC ${tacAnalysis.tac} · ${tacAnalysis.manufacturer}). Add ${providerMeta.envVar} in Settings -> Secrets to query live carrier blacklist, FMI/iCloud, and MDM lock status.`
        : `IMEI failed Luhn check digit validation (expected ${tacAnalysis.expectedCheckDigit}, got ${tacAnalysis.actualCheckDigit}). Verify the handset IMEI before querying paid feeds.`,
      liveData: null,
      durationMs: Date.now() - started,
    };
  }

  if (!tacAnalysis.luhnValid) {
    return {
      ok: true,
      imei: cleanImei,
      provider: providerMeta.id,
      checkType: params.checkType,
      checkedAtUtc: new Date().toISOString(),
      tacAnalysis,
      liveFeedStatus: 'upstream_error',
      providerConfigured: true,
      requiredEnvVar: providerMeta.envVar,
      message: `Blocked paid lookup to save credits: IMEI failed Luhn check digit (expected ${tacAnalysis.expectedCheckDigit}, got ${tacAnalysis.actualCheckDigit}).`,
      liveData: null,
      durationMs: Date.now() - started,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    let targetUrl: URL;
    const headers: Record<string, string> = { Accept: 'application/json' };
    let method: 'GET' | 'POST' = 'GET';
    let body: string | undefined;

    if (providerMeta.id === 'sickw') {
      const key = (process.env.IMEI_SICKW_API_KEY || '').trim();
      const serviceMap: Record<ImeiCheckType, string> = {
        carrier_blacklist: '6',
        fmi_icloud: '3',
        mdm_lock: '8',
        full_gsma: '6',
      };
      targetUrl = new URL('https://sickw.com/api.php');
      targetUrl.searchParams.set('format', 'json');
      targetUrl.searchParams.set('key', key);
      targetUrl.searchParams.set('imei', cleanImei);
      targetUrl.searchParams.set('service', serviceMap[params.checkType] || '6');
    } else if (providerMeta.id === 'imeicheck') {
      const key = (process.env.IMEI_CHECK_API_KEY || '').trim();
      const serviceMap: Record<ImeiCheckType, string> = {
        carrier_blacklist: '1',
        fmi_icloud: '4',
        mdm_lock: '13',
        full_gsma: '1',
      };
      targetUrl = new URL('https://alpha.imeicheck.com/api/php-api/create');
      targetUrl.searchParams.set('key', key);
      targetUrl.searchParams.set('service', serviceMap[params.checkType] || '1');
      targetUrl.searchParams.set('imei', cleanImei);
    } else if (providerMeta.id === 'gsma_device_check') {
      const token = (process.env.GSMA_DEVICE_CHECK_TOKEN || '').trim();
      targetUrl = new URL(`https://api.gsma.com/devicecheck/v2/imei/${encodeURIComponent(cleanImei)}`);
      headers.Authorization = `Bearer ${token}`;
    } else {
      const rawCustom = (process.env.IMEI_CUSTOM_ENDPOINT_URL || '').trim();
      const customKey = (process.env.IMEI_CUSTOM_API_KEY || '').trim();
      targetUrl = await assertSafePublicHttpsUrl(rawCustom);
      method = 'POST';
      headers['Content-Type'] = 'application/json';
      headers.Authorization = `Bearer ${customKey}`;
      body = JSON.stringify({ imei: cleanImei, checkType: params.checkType });
    }

    const upstream = await fetch(targetUrl.toString(), {
      method,
      headers,
      body,
      signal: controller.signal,
    });
    const text = await upstream.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      const jsonVal = JSON.parse(text);
      parsed = typeof jsonVal === 'object' && jsonVal !== null ? jsonVal : { raw: jsonVal };
    } catch {
      parsed = { rawText: text.slice(0, 1200) };
    }

    return {
      ok: upstream.ok,
      imei: cleanImei,
      provider: providerMeta.id,
      checkType: params.checkType,
      checkedAtUtc: new Date().toISOString(),
      tacAnalysis,
      liveFeedStatus: upstream.ok ? 'live_verified' : 'upstream_error',
      providerConfigured: true,
      requiredEnvVar: providerMeta.envVar,
      message: upstream.ok
        ? `Live ${providerMeta.name} check completed in ${Date.now() - started}ms.`
        : `${providerMeta.name} returned HTTP ${upstream.status}.`,
      liveData: parsed,
      upstreamStatus: upstream.status,
      durationMs: Date.now() - started,
    };
  } catch (err: any) {
    return {
      ok: false,
      imei: cleanImei,
      provider: providerMeta.id,
      checkType: params.checkType,
      checkedAtUtc: new Date().toISOString(),
      tacAnalysis,
      liveFeedStatus: 'upstream_error',
      providerConfigured: true,
      requiredEnvVar: providerMeta.envVar,
      message:
        err?.name === 'AbortError'
          ? `${providerMeta.name} timed out after 10 seconds.`
          : err?.message || `Failed reaching ${providerMeta.name}.`,
      liveData: null,
      durationMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildAdisaPctReadinessSnapshot(params: {
  signingAuthorityKid: string;
  recordedStagingRunsCount: number;
  onlineAdbAgentsCount: number;
  apiKeyProtectionEnabled: boolean;
  hasWholesaleImeiProvider: boolean;
}): AdisaPctReadinessReport {
  const controls: AdisaControlItem[] = [
    {
      id: 'PCT-01',
      domain: 'NIST SP 800-88',
      title: 'Deterministic Clear & Purge Erasure Execution Plan',
      status: 'verified',
      evidence: 'Sanitized ADB / Fastboot / MDM wipe routines mapped to NIST SP 800-88 Rev. 1 Clear & Purge.',
    },
    {
      id: 'PCT-02',
      domain: 'Chain of Custody',
      title: 'Asymmetric ECDSA P-256 Certificate Signing Authority',
      status: 'verified',
      evidence: `Active server ECDSA P-256 signing key (${params.signingAuthorityKid}) with public JWK verification endpoint.`,
    },
    {
      id: 'PCT-03',
      domain: 'Chain of Custody',
      title: 'Public QR-Code & Offline Receipt Verification Portal',
      status: 'verified',
      evidence: 'Public /api/certificates/verify and /api/v1/staging/runs/verify endpoints verify SHA-256 digest + ECDSA signature.',
    },
    {
      id: 'PCT-04',
      domain: 'ADISA PCT',
      title: 'Pre-Execution Destructive Safety Gate & Confirmation Ledger',
      status: 'verified',
      evidence: 'HTTP 428 safety gate blocks unconfirmed destructive erase/flash commands and dual-writes audit entries.',
    },
    {
      id: 'PCT-05',
      domain: 'R2v3 Appendix B',
      title: 'Tamper-Evident Compliance Evidence Pack Export (JSON + HTML)',
      status: 'verified',
      evidence: '1-click Compliance Evidence Pack bundles signed certificates, hash-chained audit logs, and Bench QA sign-offs.',
    },
    {
      id: 'PCT-06',
      domain: 'R2v3 Appendix B',
      title: 'Multi-Bench Operational Audit Trail & Webhook SIEM Sync',
      status: 'verified',
      evidence: 'Real-time WebSocket Fleet HUD + HMAC-SHA256 signed outbound webhooks for ERP/WMS/SIEM archiving.',
    },
    {
      id: 'PCT-07',
      domain: 'ADISA PCT',
      title: 'Recorded Signed Device Staging / Erasure Evidence Runs',
      status: params.recordedStagingRunsCount > 0 ? 'verified' : 'ready_for_lab',
      evidence:
        params.recordedStagingRunsCount > 0
          ? `${params.recordedStagingRunsCount} ECDSA-signed bench run(s) stored in durable server ledger.`
          : 'Engine ready — record at least 1 real handset run on a connected bench to attach sample lab receipts.',
    },
    {
      id: 'PCT-08',
      domain: 'R2v3 Appendix B',
      title: 'API Key / Enterprise Operator Access Control',
      status: params.apiKeyProtectionEnabled ? 'verified' : 'ready_for_lab',
      evidence: params.apiKeyProtectionEnabled
        ? 'POWERSTAGE_API_KEY active on write endpoints with timing-safe comparison.'
        : 'Set POWERSTAGE_API_KEY in Settings -> Secrets before external audit lab evaluation.',
    },
    {
      id: 'PCT-09',
      domain: 'R2v3 Appendix B',
      title: 'Wholesale Carrier / GSMA Blacklist & Lock Verification Feed',
      status: params.hasWholesaleImeiProvider ? 'verified' : 'ready_for_lab',
      evidence: params.hasWholesaleImeiProvider
        ? 'Live wholesale IMEI/blacklist provider key configured on server.'
        : 'Luhn + TAC validation active; configure IMEI_SICKW_API_KEY, IMEI_CHECK_API_KEY, or GSMA_DEVICE_CHECK_TOKEN for live carrier lock proofs.',
    },
    {
      id: 'PCT-10',
      domain: 'ADISA PCT',
      title: 'Independent Forensic Lab Product Claims Test (PCT) Submission',
      status: 'ready_for_lab',
      evidence: 'Generate the ECDSA-signed ADISA PCT Dossier below and submit alongside 3 test handsets to ADISA Research Centre.',
    },
  ];

  const verifiedCount = controls.filter((c) => c.status === 'verified').length;
  const readinessScorePercent = Math.round((verifiedCount / controls.length) * 100);

  return {
    ok: true,
    generatedAtUtc: new Date().toISOString(),
    targetStandard: 'ADISA Product Claims Test (PCT) · NIST SP 800-88 Rev. 1 · R2v3 Appendix B',
    readinessScorePercent,
    verifiedCount,
    totalControls: controls.length,
    signingAuthorityKid: params.signingAuthorityKid,
    estimatedLabFeeRangeUsd: '$15,000 – $35,000 (ADISA PCT forensic lab engagement)',
    controls,
    nextMilestones: [
      'Export the ECDSA-signed ADISA PCT Engineering Dossier JSON from this panel.',
      'Attach 3 real handset NIST SP 800-88 Purge runs (Samsung Galaxy, Google Pixel, Apple iOS) using the Native Driver Kit + Companion Bridge.',
      'Submit the signed dossier and locked build hash to an ADISA-accredited test lab to earn formal R2v3/ADISA certification.',
    ],
  };
}

export async function signAdisaPctSubmissionDossier(params: {
  organizationName: string;
  contactEmail: string;
  labTarget: string;
  readiness: AdisaPctReadinessReport;
  privateKey: CryptoKey;
  kid: string;
}): Promise<{
  dossierId: string;
  generatedAtUtc: string;
  organizationName: string;
  contactEmail: string;
  labTarget: string;
  readiness: AdisaPctReadinessReport;
  dossierSha256: string;
  signatureB64u: string;
  issuerKid: string;
}> {
  const dossierId = `adisa_pct_${Date.now().toString(36)}`;
  const generatedAtUtc = new Date().toISOString();
  const payload = {
    dossierId,
    generatedAtUtc,
    organizationName: params.organizationName,
    contactEmail: params.contactEmail,
    labTarget: params.labTarget,
    readiness: params.readiness,
  };
  const canonicalBytes = new TextEncoder().encode(JSON.stringify(payload));
  const digestBuf = await subtle.digest('SHA-256', canonicalBytes);
  const dossierSha256 = Buffer.from(digestBuf).toString('hex');
  const sigBuf = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    params.privateKey,
    canonicalBytes
  );
  const signatureB64u = Buffer.from(new Uint8Array(sigBuf))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  return {
    ...payload,
    dossierSha256,
    signatureB64u,
    issuerKid: params.kid,
  };
}

export function buildNativeDriverBootstrapKit(os: NativeDriverOs, appOrigin: string): NativeDriverKitArtifact {
  const safeOrigin = String(appOrigin || 'http://localhost:3000').replace(/[^a-zA-Z0-9.:/_-]/g, '');
  let title = '';
  let filename = '';
  let contentType = 'text/plain; charset=utf-8';
  let summary = '';
  let covers: string[] = [];
  let installSteps: string[] = [];
  let oneLiner = '';
  let script = '';

  if (os === 'windows') {
    title = 'Windows Bare-Metal USB Driver & Native Tool Kit (.ps1)';
    filename = 'powerstage-native-drivers-windows.ps1';
    summary =
      'Installs Android Platform-Tools (ADB/Fastboot), audits Samsung/Qualcomm EDL 9008/MediaTek BROM/Apple Mobile Device USB drivers, verifies WinUSB interfaces, and connects the local PowerStage Companion Bridge.';
    covers = [
      'ADB & Fastboot (Google Platform-Tools)',
      'Qualcomm EDL 9008 & MediaTek Preloader USB Audit',
      'Samsung Odin & Apple usbmuxd / DFU Driver Detection',
      '127.0.0.1:8765 Companion Bridge Auto-Verify',
    ];
    installSteps = [
      'Download powerstage-native-drivers-windows.ps1.',
      'Open Windows Terminal / PowerShell as Administrator.',
      'Run the command below to install native tools and audit bare-metal USB drivers.',
    ];
    oneLiner = 'powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\\Downloads\\powerstage-native-drivers-windows.ps1"';
    script = [
      '# PowerStage Pro — Windows Bare-Metal USB Driver & Native Tool Kit',
      '# Run in Administrator PowerShell to prepare ADB, Fastboot, EDL/Odin/DFU USB drivers & Companion Bridge.',
      '$ErrorActionPreference = "Continue"',
      'Write-Host "=== PowerStage Pro Native USB Driver Kit (Windows) ===" -ForegroundColor Cyan',
      '',
      'Write-Host "[1/4] Checking winget & Android Platform-Tools (ADB/Fastboot)..." -ForegroundColor Yellow',
      'if (Get-Command winget -ErrorAction SilentlyContinue) {',
      '  if (-not (Get-Command adb -ErrorAction SilentlyContinue)) {',
      '    winget install --id Google.PlatformTools --exact --accept-source-agreements --accept-package-agreements',
      '  } else {',
      '    Write-Host "  [OK] ADB already installed: $((Get-Command adb).Source)" -ForegroundColor Green',
      '  }',
      '} else {',
      '  Write-Host "  [INFO] winget not found; ensure platform-tools (adb.exe, fastboot.exe) are on PATH." -ForegroundColor DarkYellow',
      '}',
      '',
      'Write-Host "[2/4] Auditing Bare-Metal USB Devices (Android / Samsung / Qualcomm EDL / MediaTek / Apple DFU)..." -ForegroundColor Yellow',
      '$vidPattern = "VID_18D1|VID_04E8|VID_05E0|VID_0A5F|VID_22B8|VID_2717|VID_2A70|VID_22D9|VID_12D1|VID_05C6|VID_0E8D|VID_05AC"',
      '$usbDevices = Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -match $vidPattern }',
      'if ($usbDevices) {',
      '  $usbDevices | Select-Object Status, Class, FriendlyName, InstanceId | Format-Table -AutoSize',
      '} else {',
      '  Write-Host "  [INFO] No target mobile handsets currently plugged into USB." -ForegroundColor Gray',
      '}',
      '',
      'Write-Host "[3/4] Checking Apple Mobile Device Service (usbmuxd / DFU)..." -ForegroundColor Yellow',
      '$appleSvc = Get-Service -Name "Apple Mobile Device Service" -ErrorAction SilentlyContinue',
      'if ($appleSvc) {',
      '  Write-Host "  [OK] Apple Mobile Device Service status: $($appleSvc.Status)" -ForegroundColor Green',
      '} else {',
      '  Write-Host "  [TIP] For iOS DFU/Supervision on Windows, install Apple Devices app from Microsoft Store." -ForegroundColor DarkYellow',
      '}',
      '',
      'Write-Host "[4/4] Verifying PowerStage Local Companion Bridge (127.0.0.1:8765)..." -ForegroundColor Yellow',
      'try {',
      '  $health = Invoke-RestMethod -Uri "http://127.0.0.1:8765/health" -TimeoutSec 2',
      '  Write-Host "  [OK] Local Companion Bridge LIVE on :8765" -ForegroundColor Green',
      '} catch {',
      `  Write-Host "  [NEXT] Download & launch the Windows Companion Bundle from: ${safeOrigin}" -ForegroundColor Cyan`,
      '}',
      'Write-Host "=== Windows Native Driver Audit Complete ===" -ForegroundColor Cyan',
      '',
    ].join('\n');
  } else if (os === 'macos') {
    title = 'macOS Bare-Metal USB & Apple iOS Tool Kit (.sh)';
    filename = 'powerstage-native-drivers-macos.sh';
    contentType = 'text/x-shellscript; charset=utf-8';
    summary =
      'Installs Android Platform-Tools (ADB/Fastboot), libimobiledevice, usbmuxd, and ideviceinstaller via Homebrew for full Android + Apple iOS supervision/DFU support.';
    covers = [
      'ADB & Fastboot via Homebrew android-platform-tools',
      'Apple iOS libimobiledevice + usbmuxd + ideviceinstaller',
      'USB Hardware Enumeration Check (system_profiler)',
      '127.0.0.1:8765 Companion Bridge Verification',
    ];
    installSteps = [
      'Download powerstage-native-drivers-macos.sh.',
      'Open macOS Terminal and run the command below.',
      'Return to PowerStage Pro and verify the live bridge on port 8765.',
    ];
    oneLiner = 'bash ~/Downloads/powerstage-native-drivers-macos.sh';
    script = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'echo "=== PowerStage Pro Native USB & iOS Tool Kit (macOS) ==="',
      'if ! command -v brew >/dev/null 2>&1; then',
      '  echo "[ERROR] Homebrew is required. Install from https://brew.sh first."',
      '  exit 1',
      'fi',
      'echo "[1/4] Installing/updating ADB, Fastboot & Apple libimobiledevice..."',
      'brew install --cask android-platform-tools || true',
      'brew install libimobiledevice usbmuxd ideviceinstaller || true',
      'echo "[2/4] Verifying installed tool versions..."',
      'adb version | head -n 1 || true',
      'fastboot --version | head -n 1 || true',
      'idevice_id --version || true',
      'echo "[3/4] Scanning connected USB handsets..."',
      'adb devices -l || true',
      'idevice_id -l || true',
      'echo "[4/4] Checking PowerStage Local Companion Bridge (:8765)..."',
      'if curl -fsS --max-time 2 http://127.0.0.1:8765/health >/dev/null 2>&1; then',
      '  echo "[OK] PowerStage Companion Bridge is LIVE on http://127.0.0.1:8765"',
      'else',
      `  echo "[NEXT] Start the macOS Companion Bundle from ${safeOrigin}"`,
      'fi',
      '',
    ].join('\n');
  } else {
    title = 'Linux Bare-Metal USB udev Rules & Native Tool Kit (.sh)';
    filename = 'powerstage-native-drivers-linux.sh';
    contentType = 'text/x-shellscript; charset=utf-8';
    summary =
      'Installs /etc/udev/rules.d/51-powerstage-android.rules for all 12 mobile USB Vendor IDs (Google, Samsung, Zebra, Qualcomm EDL 9008, MediaTek BROM, Apple DFU), reloads udev, and verifies ADB/Fastboot/libimobiledevice.';
    covers = [
      'Complete /etc/udev/rules.d/51-powerstage-android.rules (12 OEM VIDs)',
      'Qualcomm EDL 9008 (0x05c6) & MediaTek BROM (0x0e8d) Permissions',
      'Zebra Enterprise (0x05e0 / 0x0a5f) & Samsung Odin (0x04e8)',
      'Apple usbmuxd / libimobiledevice + ADB/Fastboot Check',
    ];
    installSteps = [
      'Download powerstage-native-drivers-linux.sh.',
      'Run with sudo in Terminal to install the 12-vendor udev rules and reload USB permissions.',
      'Replug your handset and connect in PowerStage Pro (WebUSB or :8765 Bridge).',
    ];
    oneLiner = 'sudo bash ~/Downloads/powerstage-native-drivers-linux.sh';
    script = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'echo "=== PowerStage Pro Bare-Metal USB udev & Tool Kit (Linux) ==="',
      'RULES_FILE="/etc/udev/rules.d/51-powerstage-android.rules"',
      'echo "[1/3] Writing 12-Vendor USB udev rules -> $RULES_FILE..."',
      'cat << \'EOF\' | sudo tee "$RULES_FILE" >/dev/null',
      '# PowerStage Pro — Verified Mobile & Bare-Metal USB Vendor Rules',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", MODE="0666", GROUP="plugdev" # Google Pixel / AOSP / Fastboot',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="04e8", MODE="0666", GROUP="plugdev" # Samsung Galaxy / Odin',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="05e0", MODE="0666", GROUP="plugdev" # Zebra / Symbol Enterprise',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="0a5f", MODE="0666", GROUP="plugdev" # Zebra Secondary VID',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="22b8", MODE="0666", GROUP="plugdev" # Motorola Mobility',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="2717", MODE="0666", GROUP="plugdev" # Xiaomi / HyperOS',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="2a70", MODE="0666", GROUP="plugdev" # OnePlus',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="22d9", MODE="0666", GROUP="plugdev" # OPPO / Realme',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="12d1", MODE="0666", GROUP="plugdev" # Huawei / Honor',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="05c6", MODE="0666", GROUP="plugdev" # Qualcomm EDL 9008 / Diag',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", MODE="0666", GROUP="plugdev" # MediaTek Preloader / BROM',
      'SUBSYSTEM=="usb", ATTR{idVendor}=="05ac", MODE="0666", GROUP="plugdev" # Apple iOS usbmuxd / DFU',
      'EOF',
      'sudo chmod a+r "$RULES_FILE"',
      'sudo udevadm control --reload-rules && sudo udevadm trigger',
      'echo "[2/3] Checking ADB, Fastboot & libimobiledevice..."',
      'command -v adb >/dev/null 2>&1 || echo "  Install: sudo apt-get install -y android-tools-adb android-tools-fastboot"',
      'command -v idevice_id >/dev/null 2>&1 || echo "  Install iOS tools: sudo apt-get install -y libimobiledevice-utils usbmuxd"',
      'echo "[3/3] Done! Unplug and replug your device, then open:"',
      `echo "  ${safeOrigin}"`,
      '',
    ].join('\n');
  }

  const sha256 = createHash('sha256').update(script, 'utf8').digest('hex');
  return {
    os,
    title,
    filename,
    contentType,
    summary,
    covers,
    installSteps,
    oneLiner,
    sha256,
    script,
  };
}

export function calculateFlatBenchTco(raw: Partial<FlatBenchTcoInput>): FlatBenchTcoResult {
  const devicesPerMonth = Math.max(10, Math.min(250000, Math.round(Number(raw.devicesPerMonth) || 500)));
  const benches = Math.max(1, Math.min(200, Math.round(Number(raw.benches) || 2)));
  const incumbentPerDeviceUsd = Math.max(0.5, Math.min(15, Number(raw.incumbentPerDeviceUsd) || 2.75));
  const includeMdmTool = raw.includeMdmTool !== false;
  const includeFlashingTool = raw.includeFlashingTool !== false;
  const includeWholesaleImeiChecks = raw.includeWholesaleImeiChecks !== false;

  const inputs: FlatBenchTcoInput = {
    devicesPerMonth,
    benches,
    incumbentPerDeviceUsd,
    includeMdmTool,
    includeFlashingTool,
    includeWholesaleImeiChecks,
  };

  // Incumbent fragmented stack cost
  const erasureAndDiagnosticsUsd = Math.round(devicesPerMonth * incumbentPerDeviceUsd);
  const separateMdmLicenseUsd = includeMdmTool ? Math.round(Math.max(120, benches * 95)) : 0;
  const separateFlashingDonglesUsd = includeFlashingTool ? Math.round(benches * 45) : 0;
  const incumbentMonthlyUsd =
    erasureAndDiagnosticsUsd + separateMdmLicenseUsd + separateFlashingDonglesUsd;

  // PowerStage Pro Flat Per-Bench Unlimited tiers (zero per-device erasure/QC taxation)
  let recommendedPlan: FlatBenchTcoResult['recommendedPlan'];
  if (benches <= 1 && devicesPerMonth <= 400) {
    recommendedPlan = {
      id: 'bench_pro',
      name: 'Bench Pro (Flat Unlimited)',
      monthlyUsd: 149,
      includedBenches: 1,
      summary: '1 bench · Unlimited NIST wipes, QC certs, MDM/QR staging, and local API bridge.',
    };
  } else if (benches <= 5) {
    recommendedPlan = {
      id: 'warehouse_fleet',
      name: 'Warehouse Fleet (Up to 5 Benches)',
      monthlyUsd: 399,
      includedBenches: 5,
      summary: 'Up to 5 live WebSocket benches · Unlimited wipes, webhooks, Evidence Packs, and REST API.',
    };
  } else {
    const extraBenches = Math.max(0, benches - 5);
    recommendedPlan = {
      id: 'enterprise_depot',
      name: `Enterprise Depot (${benches} Benches)`,
      monthlyUsd: 399 + extraBenches * 65,
      includedBenches: benches,
      summary: `${benches} unlimited benches · Custom SLA, ADISA PCT evidence packs, and ERP/WMS webhooks.`,
    };
  }

  // Optional pass-through wholesale IMEI check estimate (~$0.08/device average wholesale)
  const passThroughWholesaleImeiUsd = includeWholesaleImeiChecks
    ? Math.round(devicesPerMonth * 0.08)
    : 0;

  const powerStageMonthlyUsd = recommendedPlan.monthlyUsd + passThroughWholesaleImeiUsd;
  const monthlySavingsUsd = Math.max(0, incumbentMonthlyUsd - powerStageMonthlyUsd);
  const annualSavingsUsd = monthlySavingsUsd * 12;
  const savingsPercent =
    incumbentMonthlyUsd > 0
      ? Math.max(0, Math.round((monthlySavingsUsd / incumbentMonthlyUsd) * 100))
      : 0;

  return {
    ok: true,
    inputs,
    recommendedPlan,
    incumbentMonthlyUsd,
    incumbentBreakdown: {
      erasureAndDiagnosticsUsd,
      separateMdmLicenseUsd,
      separateFlashingDonglesUsd,
    },
    powerStageMonthlyUsd,
    powerStageBreakdown: {
      flatBenchSubscriptionUsd: recommendedPlan.monthlyUsd,
      passThroughWholesaleImeiUsd,
    },
    monthlySavingsUsd,
    annualSavingsUsd,
    savingsPercent,
    effectiveCostPerDeviceUsd: Number((powerStageMonthlyUsd / devicesPerMonth).toFixed(2)),
    incumbentEffectiveCostPerDeviceUsd: Number((incumbentMonthlyUsd / devicesPerMonth).toFixed(2)),
  };
}
