/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Commercial Storefront, Flat-Bench Pricing & Guided Beta Tester Portal
 * Gives new shops and external beta testers a clean entry experience before diving into the
 * full technician command hub, plus real server-backed Beta Device Test Report collection.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FlaskConical,
  MessageSquarePlus,
  Rocket,
  ShieldCheck,
  Sparkles,
  Star,
  Usb,
  X,
} from 'lucide-react';
import { PowerStageLogo } from './PowerStageLogo';

export interface CommercialStorefrontModalProps {
  isOpen: boolean;
  initialSection?: 'storefront' | 'beta';
  onClose: () => void;
  onEnterWorkbench: () => void;
  onOpenShopIntake: () => void;
  onOpenBillingModal: () => void;
  onOpenInstallers: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

interface BetaReportItem {
  id: string;
  submittedAtUtc: string;
  testerName: string;
  shopType: string;
  deviceTested: string;
  transportUsed: string;
  rating: number;
  workedWell: string;
  issuesFound: string;
  wouldPayFlatBench: 'yes' | 'maybe' | 'no';
}

interface TcoPreview {
  incumbentMonthlyUsd: number;
  powerStageMonthlyUsd: number;
  monthlySavingsUsd: number;
  annualSavingsUsd: number;
  savingsPercent: number;
  recommendedPlan: {
    name: string;
    monthlyUsd: number;
  };
}

export const CommercialStorefrontModal: React.FC<CommercialStorefrontModalProps> = ({
  isOpen,
  initialSection = 'storefront',
  onClose,
  onEnterWorkbench,
  onOpenShopIntake,
  onOpenBillingModal,
  onOpenInstallers,
  onLogTelemetry,
}) => {
  const [section, setSection] = useState<'storefront' | 'beta'>(initialSection);
  const [devicesPerMonth, setDevicesPerMonth] = useState(500);
  const [benches, setBenches] = useState(2);
  const [tco, setTco] = useState<TcoPreview | null>(null);
  const [copiedBetaUrl, setCopiedBetaUrl] = useState(false);

  // Beta feedback form state
  const [testerName, setTesterName] = useState('');
  const [shopType, setShopType] = useState('independent_repair');
  const [deviceTested, setDeviceTested] = useState('');
  const [transportUsed, setTransportUsed] = useState('webusb_adb');
  const [rating, setRating] = useState(5);
  const [workedWell, setWorkedWell] = useState('');
  const [issuesFound, setIssuesFound] = useState('');
  const [wouldPayFlatBench, setWouldPayFlatBench] = useState<'yes' | 'maybe' | 'no'>('yes');
  const [contactEmail, setContactEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Live beta reports from server
  const [betaSummary, setBetaSummary] = useState({ totalSubmissions: 0, averageRating: 0, wouldPayFlatBenchCount: 0 });
  const [betaReports, setBetaReports] = useState<BetaReportItem[]>([]);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
    }
  }, [isOpen, initialSection]);

  const loadBetaReports = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/beta/feedback', { cache: 'no-store' });
      const data = await res.json();
      if (data?.ok) {
        setBetaSummary(data.summary || { totalSubmissions: 0, averageRating: 0, wouldPayFlatBenchCount: 0 });
        setBetaReports(Array.isArray(data.reports) ? data.reports : []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadBetaReports();
  }, [isOpen, loadBetaReports]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const t = setTimeout(() => {
      void fetch('/api/v1/pricing/tco-estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PowerStage-Client': 'web-ui' },
        body: JSON.stringify({
          devicesPerMonth,
          benches,
          incumbentPerDeviceUsd: 2.75,
          includeMdmTool: true,
          includeFlashingTool: true,
          includeWholesaleImeiChecks: true,
        }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (active && d?.ok) setTco(d);
        })
        .catch(() => null);
    }, 100);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [isOpen, devicesPerMonth, benches]);

  if (!isOpen) return null;

  const betaShareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?beta=1`
      : 'https://powerstage-pro.app/?beta=1';

  const handleCopyBetaLink = async () => {
    try {
      await navigator.clipboard.writeText(betaShareUrl);
      setCopiedBetaUrl(true);
      setTimeout(() => setCopiedBetaUrl(false), 2000);
    } catch {
      setCopiedBetaUrl(false);
    }
  };

  const handleSubmitBetaReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitNotice(null);
    try {
      const res = await fetch('/api/v1/beta/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-PowerStage-Client': 'web-ui' },
        body: JSON.stringify({
          testerName,
          shopType,
          deviceTested,
          transportUsed,
          rating,
          workedWell,
          issuesFound,
          wouldPayFlatBench,
          contactEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setSubmitNotice({ ok: false, text: data?.error || 'Could not submit beta report.' });
        return;
      }
      setSubmitNotice({
        ok: true,
        text: `Thank you! Beta test report ${data.report.id} saved and broadcast to the PowerStage Pro team.`,
      });
      setWorkedWell('');
      setIssuesFound('');
      setDeviceTested('');
      onLogTelemetry?.(
        'success',
        `Beta tester report submitted by ${testerName} (${rating}/5★)`,
        'POST /api/v1/beta/feedback'
      );
      void loadBetaReports();
    } catch (err: any) {
      setSubmitNotice({ ok: false, text: err?.message || 'Network error submitting beta feedback.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PowerStage Pro Storefront and Guided Beta Portal"
      className="fixed inset-0 z-[110] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-[96dvh] sm:h-auto sm:max-h-[92dvh] rounded-none sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Top Bar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <PowerStageLogo className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="font-[family-name:var(--font-display)] text-sm sm:text-base font-bold tracking-tight truncate">
                PowerStage Pro
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Commercial Storefront · Flat Per-Bench Pricing · Guided Beta Program
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setSection('storefront')}
                className={`h-7 px-3 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  section === 'storefront'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Storefront &amp; Pricing
              </button>
              <button
                type="button"
                onClick={() => setSection('beta')}
                className={`h-7 px-3 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  section === 'beta'
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Beta Tester Portal ({betaSummary.totalSubmissions})
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close storefront"
              className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 flex items-center justify-center text-slate-500 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6">
          {section === 'storefront' ? (
            <>
              {/* Hero */}
              <div className="space-y-4 border-b border-slate-200 dark:border-slate-800 pb-6">
                <div className="text-xs font-semibold text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Open Pre-Production Beta · Flat Per-Bench Unlimited Licensing</span>
                </div>
                <h1 className="font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 max-w-3xl leading-tight">
                  Replace Blancco, Phonecheck, MDM &amp; Flashing Dongles with One Browser-First Bench OS.
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
                  Unlimited NIST SP 800-88 wipes, ECDSA P-256 QR-verifiable PDF certificates, 1-screen shop intake, WebUSB + local host bridge servicing, and live multi-bench fleet webhooks—with zero per-device taxation.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenShopIntake();
                    }}
                    className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <ClipboardCheck className="w-4 h-4" />
                    <span>Launch 1-Screen Shop Intake</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSection('beta')}
                    className="h-10 px-4 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-blue-950/30 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 text-blue-700 dark:text-blue-300 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                  >
                    <FlaskConical className="w-4 h-4" />
                    <span>Join Guided Beta Test</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onEnterWorkbench();
                    }}
                    className="h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <span>Enter Full Workbench</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Interactive Savings Estimator */}
              <div className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Instant Per-Bench Savings vs. Per-Device Incumbents
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Slide your monthly volume to compare PowerStage Pro flat pricing against typical $2.75/device erasure + separate MDM &amp; flashing tools.
                    </p>
                  </div>
                  {tco && (
                    <div className="text-right shrink-0">
                      <div className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">
                        Save ${tco.annualSavingsUsd.toLocaleString()}/yr
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {tco.savingsPercent}% lower monthly cost
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold flex justify-between">
                      <span>Monthly Device Volume</span>
                      <span className="font-mono">{devicesPerMonth.toLocaleString()} phones/mo</span>
                    </label>
                    <input
                      type="range"
                      min={50}
                      max={3000}
                      step={50}
                      value={devicesPerMonth}
                      onChange={(e) => setDevicesPerMonth(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold flex justify-between">
                      <span>Active Technician Benches</span>
                      <span className="font-mono">{benches} benches</span>
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={15}
                      step={1}
                      value={benches}
                      onChange={(e) => setBenches(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>
              </div>

              {/* 3 Flat Per-Bench Plans */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                {[
                  {
                    name: 'Bench Pro',
                    price: '$149',
                    period: '/month · 1 bench',
                    highlight: false,
                    points: [
                      'Unlimited NIST SP 800-88 wipes & QC runs',
                      'ECDSA P-256 QR-verifiable PDF certificates',
                      '1-Screen Shop Intake Wizard + customer receipts',
                      'Windows / macOS / Linux / Termux Companion Bridge',
                    ],
                  },
                  {
                    name: 'Warehouse Fleet',
                    price: '$399',
                    period: '/month · up to 5 benches',
                    highlight: true,
                    points: [
                      'Everything in Bench Pro across 5 live benches',
                      'Real-time WebSocket Multi-Bench Fleet HUD',
                      'HMAC-SHA256 webhooks for ERP / Shopify / WMS',
                      'Wholesale IMEI / Carrier / iCloud API pass-through',
                    ],
                  },
                  {
                    name: 'Air-Gap & Enterprise Depot',
                    price: 'Custom',
                    period: '6+ benches · Annual SLA',
                    highlight: false,
                    points: [
                      'Unlimited benches + custom ADISA PCT lab pack',
                      'Self-hosted Docker & air-gap cleanroom bundle',
                      'Pinned custom ECDSA signing authority + SSO',
                      'Direct engineering onboarding & custom OEM profiles',
                    ],
                  },
                ].map((plan) => (
                  <div
                    key={plan.name}
                    className={`p-4 rounded-xl border flex flex-col justify-between gap-4 ${
                      plan.highlight
                        ? 'border-blue-500 dark:border-blue-500 bg-blue-50/30 dark:bg-blue-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950'
                    }`}
                  >
                    <div className="space-y-3">
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {plan.name}
                        </div>
                        <div className="mt-1 flex items-baseline gap-1">
                          <span className="font-mono text-2xl font-bold">{plan.price}</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">{plan.period}</span>
                        </div>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                        {plan.points.map((pt) => (
                          <li key={pt} className="flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenBillingModal();
                      }}
                      className={`h-9 px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        plan.highlight
                          ? 'bg-blue-600 hover:bg-blue-700 text-white'
                          : 'border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      Start 30-Day Shop Pilot
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            /* GUIDED BETA TESTER PORTAL & LIVE FEEDBACK COLLECTION */
            <div className="space-y-5">
              {/* Shareable Beta Link Banner */}
              <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Rocket className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>Direct External Beta Tester Link</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Share this link with outside testers—it automatically opens right into this guided onboarding and feedback portal.
                  </p>
                  <div className="font-mono text-[11px] text-blue-700 dark:text-blue-300 truncate">
                    {betaShareUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyBetaLink()}
                  className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedBetaUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedBetaUrl ? 'Copied Beta Link!' : 'Copy ?beta=1 Link'}</span>
                </button>
              </div>

              {/* 4-Step Guided Tester Mission */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenInstallers();
                  }}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-400 text-left space-y-1 cursor-pointer"
                >
                  <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400 font-bold">STEP 1</div>
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <Usb className="w-3.5 h-3.5" />
                    <span>Pair Phone / Bridge</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Connect via Chrome WebUSB or run the 1-click Companion Installer.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShopIntake();
                  }}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-400 text-left space-y-1 cursor-pointer"
                >
                  <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400 font-bold">STEP 2</div>
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>Run Intake Wizard</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Test IMEI check, live hardware QC probe, and NIST sign-off.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShopIntake();
                  }}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-400 text-left space-y-1 cursor-pointer"
                >
                  <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400 font-bold">STEP 3</div>
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Verify Signed PDF</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Issue an ECDSA P-256 certificate and verify its QR digest.
                  </p>
                </button>
                <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20 text-left space-y-1">
                  <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-bold">STEP 4</div>
                  <div className="text-xs font-bold flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Submit Beta Report</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Log your device &amp; feedback below to unlock 6 months Pro free.
                  </p>
                </div>
              </div>

              {/* Beta Report Form */}
              <form
                onSubmit={handleSubmitBetaReport}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3"
              >
                <div className="flex items-center gap-2 text-xs font-bold">
                  <MessageSquarePlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Submit External Beta Device Test Report</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    value={testerName}
                    onChange={(e) => setTesterName(e.target.value)}
                    placeholder="Your Name / Shop Handle *"
                    className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={deviceTested}
                    onChange={(e) => setDeviceTested(e.target.value)}
                    placeholder="Device Tested (e.g. Pixel 9, Galaxy S24) *"
                    className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                  <select
                    value={shopType}
                    onChange={(e) => setShopType(e.target.value)}
                    className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  >
                    <option value="independent_repair">Independent Repair Shop</option>
                    <option value="refurbisher_itad">Refurbisher / ITAD Warehouse</option>
                    <option value="enterprise_it">Enterprise IT / School Fleet</option>
                    <option value="individual_tester">Independent Tech / Tester</option>
                  </select>
                  <select
                    value={transportUsed}
                    onChange={(e) => setTransportUsed(e.target.value)}
                    className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  >
                    <option value="webusb_adb">Chrome WebUSB (No Install)</option>
                    <option value="termux_otg">Android-to-Android Termux OTG</option>
                    <option value="host_bridge_windows">Windows Companion Bridge</option>
                    <option value="host_bridge_macos">macOS Companion Bridge</option>
                    <option value="host_bridge_linux">Linux Companion Bridge</option>
                    <option value="wireless_adb">Wireless ADB / mDNS</option>
                    <option value="browser_only">Browser Evaluation Only</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <textarea
                    rows={2}
                    value={workedWell}
                    onChange={(e) => setWorkedWell(e.target.value)}
                    placeholder="What worked smoothly on your real device?"
                    className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                  <textarea
                    rows={2}
                    value={issuesFound}
                    onChange={(e) => setIssuesFound(e.target.value)}
                    placeholder="Any bugs, driver friction, or confusing steps?"
                    className="p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <div className="inline-flex items-center gap-1">
                      <span className="text-slate-500 dark:text-slate-400">Rating:</span>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setRating(n)}
                          aria-label={`Rate ${n} stars`}
                          className="p-0.5 cursor-pointer"
                        >
                          <Star
                            className={`w-4 h-4 ${
                              n <= rating
                                ? 'text-amber-500 fill-amber-500'
                                : 'text-slate-300 dark:text-slate-700'
                            }`}
                          />
                        </button>
                      ))}
                    </div>

                    <select
                      value={wouldPayFlatBench}
                      onChange={(e) => setWouldPayFlatBench(e.target.value as 'yes' | 'maybe' | 'no')}
                      className="h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    >
                      <option value="yes">Would pay $149/mo flat per bench: Yes</option>
                      <option value="maybe">Would pay $149/mo flat per bench: Maybe</option>
                      <option value="no">Would pay $149/mo flat per bench: No</option>
                    </select>

                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="Optional email for 6-mo Pro credit"
                      className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs w-56"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {submitting ? 'Saving Report…' : 'Submit Beta Test Report'}
                  </button>
                </div>

                {submitNotice && (
                  <div
                    className={`text-xs font-medium ${
                      submitNotice.ok
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {submitNotice.text}
                  </div>
                )}
              </form>

              {/* Recent Community Beta Reports */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold">External Beta Reports Feed</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {betaSummary.totalSubmissions} reports · Avg {betaSummary.averageRating || '—'}/5★ · {betaSummary.wouldPayFlatBenchCount} ready to buy
                  </span>
                </div>
                {betaReports.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No external beta reports yet. Copy the <span className="font-mono">?beta=1</span> link above and send it to your first 5 testers!
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {betaReports.slice(0, 8).map((r) => (
                      <div key={r.id} className="px-4 py-3 space-y-1 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {r.testerName} · <span className="font-mono text-blue-600 dark:text-blue-400">{r.deviceTested}</span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {r.rating}/5★ · {r.transportUsed} · Pay: {r.wouldPayFlatBench.toUpperCase()}
                          </div>
                        </div>
                        {r.workedWell && (
                          <p className="text-slate-600 dark:text-slate-400">
                            <strong className="text-emerald-700 dark:text-emerald-400">Worked:</strong> {r.workedWell}
                          </p>
                        )}
                        {r.issuesFound && (
                          <p className="text-slate-600 dark:text-slate-400">
                            <strong className="text-amber-700 dark:text-amber-400">Feedback:</strong> {r.issuesFound}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
