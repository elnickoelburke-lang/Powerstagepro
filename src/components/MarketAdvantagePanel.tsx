/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Market Advantage & Competitive Operations Panel
 * Implements all 4 strategic commercial differentiators against legacy per-device incumbents:
 * 1. Wholesale IMEI / Carrier Blacklist / FMI / MDM Lookup Proxy (+ Real Luhn & TAC Analyzer)
 * 2. ADISA Product Claims Test (PCT) & R2v3 Lab Readiness + ECDSA-Signed Submission Dossier
 * 3. Native Bare-Metal USB Driver & Tool Kits (Windows / macOS / Linux 12-Vendor udev)
 * 4. Flat Per-Bench Unlimited vs. Incumbent Per-Device TCO & Margin Calculator
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Calculator,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileSignature,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Usb,
} from 'lucide-react';
import { getClientAuthHeaders } from '../utils/authHeaders';
import { triggerBrowserDownload } from '../utils/complianceEvidencePack';

type AdvantageSubTab = 'imei' | 'adisa' | 'drivers' | 'tco';
type ImeiProviderId = 'sickw' | 'imeicheck' | 'gsma_device_check' | 'custom_proxy';
type ImeiCheckType = 'carrier_blacklist' | 'fmi_icloud' | 'mdm_lock' | 'full_gsma';

interface ImeiProviderStatus {
  id: ImeiProviderId;
  name: string;
  envVar: string;
  configured: boolean;
  typicalWholesaleCostUsd: string;
  supportedChecks: ImeiCheckType[];
}

interface WholesaleImeiResult {
  ok: boolean;
  imei: string;
  provider: ImeiProviderId;
  checkType: ImeiCheckType;
  checkedAtUtc: string;
  tacAnalysis: {
    tac: string;
    manufacturer: string;
    familyHint: string;
    luhnValid: boolean;
    expectedCheckDigit: number;
    actualCheckDigit: number;
  };
  liveFeedStatus: 'live_verified' | 'credentials_required' | 'upstream_error';
  providerConfigured: boolean;
  requiredEnvVar: string;
  message: string;
  liveData?: Record<string, unknown> | null;
  durationMs: number;
}

interface AdisaReadinessReport {
  ok: boolean;
  generatedAtUtc: string;
  targetStandard: string;
  readinessScorePercent: number;
  verifiedCount: number;
  totalControls: number;
  signingAuthorityKid: string;
  estimatedLabFeeRangeUsd: string;
  controls: Array<{
    id: string;
    domain: string;
    title: string;
    status: 'verified' | 'ready_for_lab' | 'action_needed';
    evidence: string;
  }>;
  nextMilestones: string[];
}

interface NativeDriverKit {
  os: 'windows' | 'macos' | 'linux';
  title: string;
  filename: string;
  summary: string;
  covers: string[];
  installSteps: string[];
  oneLiner: string;
  sha256: string;
  downloadUrl: string;
}

interface FlatBenchTcoResult {
  ok: boolean;
  recommendedPlan: {
    id: string;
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

export interface MarketAdvantagePanelProps {
  onOpenBillingModal?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const MarketAdvantagePanel: React.FC<MarketAdvantagePanelProps> = ({
  onOpenBillingModal,
  onLogTelemetry,
}) => {
  const [subTab, setSubTab] = useState<AdvantageSubTab>('imei');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Pillar 1: Wholesale IMEI / Lock Feed state
  const [providers, setProviders] = useState<ImeiProviderStatus[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<ImeiProviderId>('sickw');
  const [selectedCheckType, setSelectedCheckType] = useState<ImeiCheckType>('carrier_blacklist');
  const [imeiInput, setImeiInput] = useState('353915101234568');
  const [imeiBusy, setImeiBusy] = useState(false);
  const [imeiResult, setImeiResult] = useState<WholesaleImeiResult | null>(null);
  const [imeiError, setImeiError] = useState<string | null>(null);

  // Pillar 2: ADISA PCT & R2v3 Readiness state
  const [adisaReport, setAdisaReport] = useState<AdisaReadinessReport | null>(null);
  const [adisaOrgName, setAdisaOrgName] = useState('PowerStage Pro Refurbishment Lab');
  const [adisaEmail, setAdisaEmail] = useState('compliance@powerstage.pro');
  const [adisaLabTarget, setAdisaLabTarget] = useState('ADISA Research Centre (PCT Level 1–3 / R2v3 Appendix B)');
  const [dossierBusy, setDossierBusy] = useState(false);
  const [dossierNotice, setDossierNotice] = useState<string | null>(null);

  // Pillar 3: Bare-Metal Native Driver Kits state
  const [driverKits, setDriverKits] = useState<NativeDriverKit[]>([]);

  // Pillar 4: Flat Per-Bench vs. Incumbent Per-Device TCO state
  const [devicesPerMonth, setDevicesPerMonth] = useState(600);
  const [benches, setBenches] = useState(3);
  const [incumbentPerDeviceUsd, setIncumbentPerDeviceUsd] = useState(2.75);
  const [includeMdmTool, setIncludeMdmTool] = useState(true);
  const [includeFlashingTool, setIncludeFlashingTool] = useState(true);
  const [includeWholesaleImeiChecks, setIncludeWholesaleImeiChecks] = useState(true);
  const [tcoResult, setTcoResult] = useState<FlatBenchTcoResult | null>(null);

  const [loading, setLoading] = useState(false);

  const copyToClipboard = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setCopiedKey(null);
    }
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [provRes, adisaRes, kitsRes] = await Promise.all([
        fetch('/api/v1/imei/providers', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
        fetch('/api/v1/adisa/pct-readiness', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
        fetch('/api/v1/companion/driver-kits', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      ]);
      if (provRes?.ok && Array.isArray(provRes.providers)) {
        setProviders(provRes.providers);
      }
      if (adisaRes?.ok) {
        setAdisaReport(adisaRes);
      }
      if (kitsRes?.ok && Array.isArray(kitsRes.kits)) {
        setDriverKits(kitsRes.kits);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Live server-backed TCO estimate calculation
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void fetch('/api/v1/pricing/tco-estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PowerStage-Client': 'web-ui' },
        body: JSON.stringify({
          devicesPerMonth,
          benches,
          incumbentPerDeviceUsd,
          includeMdmTool,
          includeFlashingTool,
          includeWholesaleImeiChecks,
        }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (active && data?.ok) setTcoResult(data);
        })
        .catch(() => null);
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    devicesPerMonth,
    benches,
    incumbentPerDeviceUsd,
    includeMdmTool,
    includeFlashingTool,
    includeWholesaleImeiChecks,
  ]);

  const handleRunImeiLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setImeiBusy(true);
    setImeiError(null);
    try {
      const authHeaders = await getClientAuthHeaders();
      const res = await fetch('/api/v1/imei/lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
          ...authHeaders,
        },
        body: JSON.stringify({
          imei: imeiInput,
          provider: selectedProvider,
          checkType: selectedCheckType,
        }),
      });
      const data = await res.json();
      if (!res.ok && !data?.tacAnalysis) {
        setImeiError(data?.error || 'IMEI lookup failed.');
        setImeiResult(null);
      } else {
        setImeiResult(data);
        onLogTelemetry?.(
          data.liveFeedStatus === 'live_verified' ? 'success' : 'info',
          `[IMEI Lookup] ${data.imei} (${data.tacAnalysis?.manufacturer}) -> ${data.liveFeedStatus}`,
          `POST /api/v1/imei/lookup`
        );
      }
    } catch (err: any) {
      setImeiError(err?.message || 'Network error contacting /api/v1/imei/lookup.');
    } finally {
      setImeiBusy(false);
    }
  };

  const handleExportAdisaDossier = async () => {
    setDossierBusy(true);
    setDossierNotice(null);
    try {
      const authHeaders = await getClientAuthHeaders();
      const res = await fetch('/api/v1/adisa/pct-dossier', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
          ...authHeaders,
        },
        body: JSON.stringify({
          organizationName: adisaOrgName,
          contactEmail: adisaEmail,
          labTarget: adisaLabTarget,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.dossier) {
        setDossierNotice(data?.error || 'Failed to sign ADISA PCT dossier.');
        return;
      }
      const filename = `PowerStage_ADISA_PCT_Dossier_${data.dossier.dossierId}.json`;
      triggerBrowserDownload(
        filename,
        JSON.stringify(data.dossier, null, 2),
        'application/json;charset=utf-8'
      );
      setDossierNotice(
        `Signed ADISA PCT Dossier downloaded (${data.dossier.dossierId} · KID ${data.dossier.issuerKid} · SHA-256 ${String(data.dossier.dossierSha256).slice(0, 14)}…).`
      );
      onLogTelemetry?.(
        'success',
        `Exported ECDSA-signed ADISA PCT Lab Submission Dossier (${data.dossier.dossierId})`,
        'POST /api/v1/adisa/pct-dossier'
      );
    } catch (err: any) {
      setDossierNotice(err?.message || 'Unable to export ADISA PCT dossier.');
    } finally {
      setDossierBusy(false);
    }
  };

  const SUB_TABS: Array<{ id: AdvantageSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'imei', label: 'Wholesale IMEI & Lock Feed', icon: Search },
    { id: 'adisa', label: 'ADISA PCT & R2v3 Lab', icon: Award },
    { id: 'drivers', label: 'Bare-Metal USB Driver Kits', icon: Usb },
    { id: 'tco', label: 'Flat Per-Bench TCO', icon: Calculator },
  ];

  return (
    <div className="space-y-5">
      {/* Header Summary */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
            Market Advantage Suite · Wholesale Feeds · ADISA Lab · Bare-Metal USB · Flat Pricing
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Every operational moat needed to displace per-device incumbents (Blancco, Phonecheck, NSYS) directly inside PowerStage Pro.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Live State</span>
        </button>
      </div>

      {/* Sub-Tab Strip */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const isActive = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                isActive
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: WHOLESALE IMEI / CARRIER / FMI / MDM LOOKUP */}
      {subTab === 'imei' && (
        <div className="space-y-4">
          <form
            onSubmit={handleRunImeiLookup}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  15-Digit Handset IMEI
                </label>
                <input
                  type="text"
                  value={imeiInput}
                  onChange={(e) => setImeiInput(e.target.value)}
                  placeholder="353915101234568"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Wholesale Feed Provider
                </label>
                <select
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value as ImeiProviderId)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="sickw">SickW Wholesale API ($0.04–$0.18)</option>
                  <option value="imeicheck">IMEIcheck.com Wholesale API</option>
                  <option value="gsma_device_check">GSMA Device Check Direct</option>
                  <option value="custom_proxy">Custom HTTPS Wholesale Feed</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Check Scope
                </label>
                <select
                  value={selectedCheckType}
                  onChange={(e) => setSelectedCheckType(e.target.value as ImeiCheckType)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="carrier_blacklist">Carrier Blacklist &amp; Financial Status</option>
                  <option value="fmi_icloud">Apple Find My iPhone / iCloud Lock</option>
                  <option value="mdm_lock">Corporate MDM / Activation Lock</option>
                  <option value="full_gsma">Full GSMA Device Profile</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Always runs Luhn checksum &amp; TAC verification before spending any wholesale API credit.
              </span>
              <button
                type="submit"
                disabled={imeiBusy}
                className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{imeiBusy ? 'Checking…' : 'Run IMEI & Lock Check'}</span>
              </button>
            </div>
          </form>

          {imeiError && (
            <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
              {imeiError}
            </div>
          )}

          {imeiResult && (
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                  IMEI {imeiResult.imei}
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    imeiResult.liveFeedStatus === 'live_verified'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : imeiResult.tacAnalysis.luhnValid
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {imeiResult.liveFeedStatus === 'live_verified'
                    ? 'LIVE FEED VERIFIED'
                    : imeiResult.tacAnalysis.luhnValid
                      ? 'LUHN VALID · ADD FEED KEY FOR LIVE CARRIER DATA'
                      : 'INVALID LUHN CHECKSUM'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">TAC Prefix</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {imeiResult.tacAnalysis.tac}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">OEM Allocation</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {imeiResult.tacAnalysis.manufacturer}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Family Hint</div>
                  <div className="text-slate-800 dark:text-slate-200">
                    {imeiResult.tacAnalysis.familyHint}
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-400">{imeiResult.message}</p>

              {imeiResult.liveData && (
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-48">
                  {JSON.stringify(imeiResult.liveData, null, 2)}
                </pre>
              )}
            </div>
          )}

          {/* Server Provider Readiness Matrix */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-900 dark:text-slate-100">
              Configured Server-Side Wholesale Lookup Feeds (Keys Stay Strictly on Server)
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {providers.map((p) => (
                <div
                  key={p.id}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono text-slate-700 dark:text-slate-300">{p.envVar}</span>
                      {' · '}
                      {p.typicalWholesaleCostUsd}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-[11px] font-semibold shrink-0 ${
                      p.configured
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {p.configured ? 'LIVE CONFIGURED' : 'SET SECRET IN ENV'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ADISA PCT & R2V3 LAB SUBMISSION READINESS */}
      {subTab === 'adisa' && adisaReport && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Engineering Readiness</div>
              <div className="font-mono text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {adisaReport.readinessScorePercent}%
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {adisaReport.verifiedCount} / {adisaReport.totalControls} controls verified live
              </div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Signing Authority</div>
              <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 mt-1 truncate">
                {adisaReport.signingAuthorityKid}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">ECDSA P-256 + SHA-256</div>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">External Lab Budget</div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1">
                $15k – $35k
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">ADISA PCT Forensic Test</div>
            </div>
          </div>

          {/* Export Signed Lab Submission Dossier */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
              <FileSignature className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Generate ECDSA-Signed ADISA PCT &amp; R2v3 Lab Submission Dossier</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                value={adisaOrgName}
                onChange={(e) => setAdisaOrgName(e.target.value)}
                placeholder="Organization / Facility Name"
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
              <input
                type="email"
                value={adisaEmail}
                onChange={(e) => setAdisaEmail(e.target.value)}
                placeholder="Compliance Contact Email"
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
              <input
                type="text"
                value={adisaLabTarget}
                onChange={(e) => setAdisaLabTarget(e.target.value)}
                placeholder="Target Forensic Lab"
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Cryptographically signs all 10 live control statuses + SHA-256 digest with your server ECDSA P-256 key.
              </span>
              <button
                type="button"
                onClick={() => void handleExportAdisaDossier()}
                disabled={dossierBusy}
                className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{dossierBusy ? 'Signing…' : 'Download Signed ADISA Dossier (.json)'}</span>
              </button>
            </div>
            {dossierNotice && (
              <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                {dossierNotice}
              </div>
            )}
          </div>

          {/* 10-Control Matrix */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {adisaReport.controls.map((c) => (
              <div key={c.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-400">{c.id}</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{c.title}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{c.evidence}</p>
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                    c.status === 'verified'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-blue-600 dark:text-blue-400'
                  }`}
                >
                  {c.status === 'verified' ? 'VERIFIED' : 'READY FOR LAB'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: BARE-METAL USB DRIVER & TOOL KITS */}
      {subTab === 'drivers' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {driverKits.map((kit) => (
              <div
                key={kit.os}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                    <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>{kit.title}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {kit.summary}
                  </p>
                  <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                    {kit.covers.map((item) => (
                      <li key={item} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="p-2 rounded-lg bg-slate-950 text-slate-100 font-mono text-[10px] overflow-x-auto">
                    {kit.oneLiner}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 truncate">
                    SHA-256: {kit.sha256}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <a
                    href={kit.downloadUrl}
                    download={kit.filename}
                    className="flex-1 h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Kit</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyToClipboard(`kit-${kit.os}`, kit.oneLiner)}
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copiedKey === `kit-${kit.os}` ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === `kit-${kit.os}` ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-xs text-slate-600 dark:text-slate-400 flex items-start gap-2.5">
            <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <span>
              Pair these native driver kits with the self-hosted Companion Bridge (port <strong className="font-mono text-slate-900 dark:text-slate-100">127.0.0.1:8765</strong>) in the Installers tab to unlock bare-metal Qualcomm EDL 9008, MediaTek BROM, Samsung Odin, Zebra StageNow, and Apple iOS DFU/usbmuxd directly from your browser.
            </span>
          </div>
        </div>
      )}

      {/* TAB 4: FLAT PER-BENCH UNLIMITED VS. PER-DEVICE INCUMBENT TCO */}
      {subTab === 'tco' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex justify-between">
                  <span>Devices / Month</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">{devicesPerMonth.toLocaleString()}</span>
                </label>
                <input
                  type="range"
                  min={50}
                  max={5000}
                  step={50}
                  value={devicesPerMonth}
                  onChange={(e) => setDevicesPerMonth(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex justify-between">
                  <span>Active Shop Benches</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">{benches}</span>
                </label>
                <input
                  type="range"
                  min={1}
                  max={25}
                  step={1}
                  value={benches}
                  onChange={(e) => setBenches(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 flex justify-between">
                  <span>Incumbent Fee / Device</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">${incumbentPerDeviceUsd.toFixed(2)}</span>
                </label>
                <input
                  type="range"
                  min={1}
                  max={6}
                  step={0.25}
                  value={incumbentPerDeviceUsd}
                  onChange={(e) => setIncumbentPerDeviceUsd(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeMdmTool}
                  onChange={(e) => setIncludeMdmTool(e.target.checked)}
                />
                <span>Replace separate MDM staging tool</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeFlashingTool}
                  onChange={(e) => setIncludeFlashingTool(e.target.checked)}
                />
                <span>Replace paid flashing dongles</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeWholesaleImeiChecks}
                  onChange={(e) => setIncludeWholesaleImeiChecks(e.target.checked)}
                />
                <span>Include pass-through wholesale IMEI checks (~$0.08/device)</span>
              </label>
            </div>
          </div>

          {tcoResult && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-1.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Legacy Per-Device Stack (Blancco / Phonecheck / NSYS)
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                  ${tcoResult.incumbentMonthlyUsd.toLocaleString()}/mo
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Effective ${tcoResult.incumbentEffectiveCostPerDeviceUsd.toFixed(2)}/device across erasure + MDM + dongles
                </div>
              </div>

              <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/40 dark:bg-blue-950/20 space-y-1.5">
                <div className="text-[11px] text-blue-700 dark:text-blue-300 font-semibold">
                  PowerStage Pro · {tcoResult.recommendedPlan.name}
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  ${tcoResult.powerStageMonthlyUsd.toLocaleString()}/mo
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  Effective ${tcoResult.effectiveCostPerDeviceUsd.toFixed(2)}/device (flat ${tcoResult.powerStageBreakdown.flatBenchSubscriptionUsd} + ${tcoResult.powerStageBreakdown.passThroughWholesaleImeiUsd} wholesale IMEI)
                </div>
              </div>

              <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/25 space-y-1.5">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">
                  Projected Net Savings ({tcoResult.savingsPercent}% Lower)
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  ${tcoResult.annualSavingsUsd.toLocaleString()}/yr
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  Saves ${tcoResult.monthlySavingsUsd.toLocaleString()} every month with zero per-device wipe fees
                </div>
              </div>
            </div>
          )}

          {onOpenBillingModal && (
            <div className="flex items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Lock in flat per-bench unlimited licensing via Stripe checkout or enterprise invoice.</span>
              </div>
              <button
                type="button"
                onClick={onOpenBillingModal}
                className="h-9 px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Flat-Bench Plans
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
