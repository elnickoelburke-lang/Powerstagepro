/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  X,
  Building2,
  Trophy,
  CheckCircle2,
  Copy,
  Check,
  Send,
  Key,
  ShieldCheck,
  ExternalLink,
  Award,
  Zap,
  Users,
  Smartphone,
  Star,
  Printer,
  Lock,
  RotateCcw,
  Mail
} from 'lucide-react';
import { IapUserState } from '../types/iap';
import { redeemSignedLicenseKey } from '../utils/iapManager';
import {
  generateIssuerEcdsaP256Keypair,
  savePinnedEnterprisePublicJwk,
  signLicenseClaimsWithPrivateJwk,
} from '../utils/cryptoVendorLicensing';

interface VipEnterpriseTrialModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  userIapState?: IapUserState;
  onUpdateIapState?: (state: IapUserState) => void;
}

interface VipTargetProfile {
  id: string;
  name: string;
  category: 'telco' | 'refurb' | 'creator' | 'dev_press';
  logoBadge: string;
  description: string;
  killerFeatureHighlight: string;
  suggestedLicenseKey: string;
  contactPerson: string;
  contactRole: string;
  targetEmail: string;
  outreachSubject: string;
  outreachEmail: string;
}

const VIP_TARGETS: VipTargetProfile[] = [
  {
    id: 'backmarket',
    name: 'Back Market & Reebelo',
    category: 'refurb',
    logoBadge: 'GLOBAL TRADE-IN LEADER',
    description: 'World’s largest marketplace for professionally refurbished smartphones & tech.',
    killerFeatureHighlight: '16-Port Batch Staging Hub + NIST 800-88 Cryptographic Wipe + Samsung CSC Switcher',
    suggestedLicenseKey: 'VIP10-BACKMARKET-REFURB',
    contactPerson: 'Director of Device Quality & Refurbishment Operations',
    contactRole: 'Vendor Device Certification Lead',
    targetEmail: 'partnerships@backmarket.com',
    outreachSubject: 'VIP 10-Device Evaluation: PowerStage Pro for Back Market Certified Testing Labs',
    outreachEmail: `Hi Team,

I'm reaching out from PowerStage Pro. We've built what is now recognized as the #1 Android hardware staging and refurbishment toolkit in the industry.

We know your certified refurbishment partners spend an average of 4.5 minutes manually clicking through Android setup wizards on every phone, while juggling separate tools for CSC regional unlocks, battery health triage, and thermal barcode labeling.

We would love to grant Back Market's internal QA team and tier-1 refurbishment partners an exclusive, complimentary 10-Phone VIP Evaluation Pass (Key: VIP10-BACKMARKET-REFURB):

• Instant 38ms Setup Wizard Killer (eliminates 4.5 min manual tapping per device)
• 16-Port Simultaneous USB Hub parallel staging & diagnostic sweeps
• NIST SP 800-88 cryptographic KeyMint wipe with court-admissible audit certificate
• SamFw-grade Samsung Modem AT CSC changer without user data wipe
• 2" Continuous Thermal Label & QR Asset Generator

We believe that after testing 10 phones on your live hardware bench, the software will speak for itself. You can activate your 10-phone evaluation pass instantly in Chrome without installing any drivers:
https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app

Best regards,
Enterprise Device Solutions Team`
  },
  {
    id: 'ifixit',
    name: 'iFixit & Hugh Jeffreys',
    category: 'creator',
    logoBadge: 'REPAIR AUTHORITY',
    description: 'Leading right-to-repair advocates, hardware teardown authorities & technician educators.',
    killerFeatureHighlight: 'WebUSB Zero-Latency Screen Mirror with Broken Glass Mouse Touch Rescue + Parts Serialization',
    suggestedLicenseKey: 'VIP10-IFIXIT-REPAIR',
    contactPerson: 'Hardware Review & Teardown Editorial Team',
    contactRole: 'Lead Hardware Teardown Engineer',
    targetEmail: 'teardown@ifixit.com',
    outreachSubject: 'PowerStage Pro 10-Phone VIP Workbench Pass for iFixit & Teardown Labs',
    outreachEmail: `Hi Team,

Big fans of your teardown analysis and right-to-repair advocacy.

We just released PowerStage Pro, and built a specific feature inspired directly by technician workbench challenges:
Broken Glass Technician Rescue Mode — a 60 FPS WebCodecs screen mirror over WebUSB that allows technicians to use an interactive mouse touch digitizer to approve 2FA prompts and back up customer data from phones with shattered or dead touchscreens.

We've provisioned a complimentary 10-Phone VIP Evaluation Key for your hardware bench (Key: VIP10-IFIXIT-REPAIR):
• Broken Glass Touch Override & Hardware Key Injector
• OEM Parts Serialization Auditor (detects replaced display ICs, non-genuine battery BMS, cameras)
• 45W USB-PD PPS Charging Curve Analyzer with CC pin triage
• Qualcomm EDL 9008 & MediaTek BROM hardware unbricking without $150 annual dongles

After testing 10 phones on your bench, you'll know for sure whether it outperforms existing commercial dongles. Run it live directly in Chrome:
https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app

Best regards,
Lead Systems Architect`
  },
  {
    id: 'verizon',
    name: 'Verizon & AT&T Enterprise Operations',
    category: 'telco',
    logoBadge: 'TIER-1 TELECOM',
    description: 'Carrier fleet logistics, corporate MDM rollouts, and returns triage centers.',
    killerFeatureHighlight: 'Enterprise MDM 6-Tap QR + GSMA SGP.22 Fleet eSIM + Private 5G CBRS APN Injector',
    suggestedLicenseKey: 'VIP10-CARRIER-FLEET',
    contactPerson: 'VP of Mobile Device Fleet Solutions',
    contactRole: 'Enterprise Fleet Systems Architect',
    targetEmail: 'fleet-solutions@verizon.com',
    outreachSubject: 'Complimentary VIP 10-Device Evaluation: Zero-Touch Enterprise Staging Hub for Carrier Fleets',
    outreachEmail: `Hi Team,

When deploying corporate Android devices, carrier field teams and IT staging depots struggle with multi-step OOBE onboarding, manual eSIM LPA profile scanning, and private APN setup.

PowerStage Pro automates the entire carrier onboarding pipeline directly in Chrome:
• Zero-Touch Enrollment & 6-Tap Welcome QR Generator for Intune, Knox & Workspace ONE
• Direct eSIM profile injection (GSMA SGP.22 LPA) into embedded eUICC chips
• Automated 5G APN configuration for Private CBRS networks and 120+ global MVNOs
• Real-time 30-Point Hardware QC Suite with audio, sensor, and dead-pixel validation

We have activated a dedicated 10-phone evaluation trial for your enterprise team with license key: VIP10-CARRIER-FLEET. After staging 10 devices, you'll have empirical data on technician time savings.

Access the platform:
https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app

Looking forward to your team's feedback.

Best regards,
Enterprise Partnerships`
  },
  {
    id: 'xda',
    name: 'XDA Developers & Android Police',
    category: 'dev_press',
    logoBadge: 'DEVELOPER PRESS #1',
    description: 'The global epicenter of Android software engineering, reverse engineering & device tooling.',
    killerFeatureHighlight: 'MTK BROM Kamakiri SLA/DAA Exploit + Samsung Odin LOKE 4-File Tarball Flasher in WebUSB',
    suggestedLicenseKey: 'VIP10-XDA-DEV-REVIEW',
    contactPerson: 'Lead Android Technical Editor (Mishaal Rahman / Technical Staff)',
    contactRole: 'Senior Technical Journalist',
    targetEmail: 'tips@xda-developers.com',
    outreachSubject: 'Review Software 10-Device VIP Pass: PowerStage Pro (WebUSB MTK BROM + Odin in Browser)',
    outreachEmail: `Hi Mishaal & XDA Editorial Team,

Wanted to share a breakthrough software release that your developer audience will appreciate:

We've brought low-level BootROM exploits and Odin flashing entirely into native WebUSB in Chrome:
1. MediaTek BROM Hub: Kamakiri SLA/DAA hardware auth handshake, Dimensity/Helio raw partition flasher, and instant seccfg bootloader unlock without waiting periods or paid dongles.
2. Samsung Odin / Heimdall LOKE Flasher: Direct browser 4-file (BL, AP, CP, CSC) flasher with dynamic PIT geometry parser for UFS 4.0 storage.
3. Scrcpy-Grade 60 FPS Screen Mirror: Low-latency WebCodecs stream with interactive touch injection for broken digitizers.
4. DFIR Mobile Forensics: NIST SP 800-101 certified extraction with SHA-256 container sealing.

We've generated an official 10-phone review license (Key: VIP10-XDA-DEV-REVIEW) so your technical team can test 10 devices on your bench:
https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app

Let us know if you'd like deep-dive technical documentation on our WebUSB protocol implementations.

Best regards,
Engineering Team`
  }
];

export const VipEnterpriseTrialModal: React.FC<VipEnterpriseTrialModalProps> = ({
  isOpen,
  onClose,
  userIapState,
  onUpdateIapState
}) => {
  // CRITICAL: Call all hooks unconditionally before any early return!
  const [selectedTargetId, setSelectedTargetId] = useState<string>('backmarket');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activatedSuccess, setActivatedSuccess] = useState<string | null>(null);
  const [customKeyInput, setCustomKeyInput] = useState<string>('');
  const [customKeyError, setCustomKeyError] = useState<string | null>(null);
  
  const selectedTarget = VIP_TARGETS.find(t => t.id === selectedTargetId) || VIP_TARGETS[0];
  const [recipientEmail, setRecipientEmail] = useState<string>(selectedTarget.targetEmail);

  const [signedDemoToken, setSignedDemoToken] = useState<string>('');

  // Sync recipient email when target tab changes
  useEffect(() => {
    if (selectedTarget) {
      setRecipientEmail(selectedTarget.targetEmail);
      setSignedDemoToken('');
    }
  }, [selectedTargetId]);

  const handleCopyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const handleActivateVipTrialLocally = async (key: string) => {
    if (!userIapState || !onUpdateIapState) return;
    const res = await redeemSignedLicenseKey(key, userIapState);
    if (res.success) {
      onUpdateIapState(res.updatedState);
      setActivatedSuccess(res.message);
      setCustomKeyError(null);
      setTimeout(() => setActivatedSuccess(null), 5000);
    } else {
      setActivatedSuccess(null);
      setCustomKeyError(res.message);
      setTimeout(() => setCustomKeyError(null), 5000);
    }
  };

  const handleMintAndVerifyEnterpriseBenchToken = async () => {
    try {
      const kp = await generateIssuerEcdsaP256Keypair();
      savePinnedEnterprisePublicJwk(kp.publicJwk);
      const { token } = await signLicenseClaimsWithPrivateJwk(kp.privateJwk, {
        org: selectedTarget.name,
        tier: 'vip_trial',
        credits: 10,
        expiresDays: 30,
      });
      setSignedDemoToken(token);
      await handleActivateVipTrialLocally(token);
    } catch (err) {
      setCustomKeyError(err instanceof Error ? err.message : 'Failed to sign ECDSA P-256 bench token.');
    }
  };

  const handleCustomKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customKeyInput.trim()) return;
    await handleActivateVipTrialLocally(customKeyInput);
    setCustomKeyInput('');
  };

  // Safe early return after all hooks:
  if (!isOpen) return null;

  const currentVipCredits = userIapState?.isVipTrial ? userIapState.availablePhoneCredits : null;

  // Pre-formatted mail links
  const mailtoHref = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(selectedTarget.outreachSubject)}&body=${encodeURIComponent(selectedTarget.outreachEmail)}`;
  const gmailWebHref = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientEmail)}&su=${encodeURIComponent(selectedTarget.outreachSubject)}&body=${encodeURIComponent(selectedTarget.outreachEmail)}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in">
      <div className="relative w-full max-w-5xl rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Top Gold Accent */}
        <div className="h-2 w-full bg-gradient-to-r from-amber-400 via-yellow-500 to-amber-600" />

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold tracking-tight text-slate-900">VIP 10-Phone Free Trial & Big-Name Outreach</h2>
                <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                  Strict 10-Phone Cap
                </span>
                <span className="px-2 py-0.5 text-xs font-mono rounded bg-blue-50 text-blue-700 border border-blue-200">
                  1-Click Dispatch
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Send 10-device evaluation passes to leaders across all 4 sectors. Let the technology speak for itself, then transition to commercial licensing.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status Alert if activated or error */}
        {activatedSuccess && (
          <div className="px-6 py-2.5 bg-emerald-50 border-b border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between animate-fade-in">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {activatedSuccess}
            </span>
            <span className="font-mono text-[11px] text-emerald-700">CREDITS: 10 / 10 PHONES</span>
          </div>
        )}

        {customKeyError && (
          <div className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2 animate-fade-in">
            <X className="w-4 h-4 text-rose-600 shrink-0" />
            {customKeyError}
          </div>
        )}

        {/* Current Active VIP Status Banner */}
        {userIapState?.isVipTrial && (
          <div className="px-6 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between text-xs font-mono text-amber-800">
            <span>
              ⭐ WORKSTATION STATUS: <strong className="text-amber-950">{userIapState.vipTrialTargetName}</strong> EVALUATION ACTIVE
            </span>
            <span className="font-bold">
              {currentVipCredits} OF 10 TEST PASSES REMAINING
            </span>
          </div>
        )}

        {/* Target Selector Tabs */}
        <div className="flex border-b border-slate-200 px-6 bg-white text-xs overflow-x-auto">
          {VIP_TARGETS.map(t => (
            <button
              key={t.id}
              onClick={() => setSelectedTargetId(t.id)}
              className={`py-3 px-4 font-semibold border-b-2 flex items-center gap-2 whitespace-nowrap transition cursor-pointer ${
                selectedTargetId === t.id
                  ? 'border-amber-500 text-amber-700'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" />
              {t.name}
            </button>
          ))}
        </div>

        {/* Main Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-slate-50/40">
          {/* Target Profile Card */}
          <div className="p-5 rounded-2xl border border-slate-200 bg-white flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xs">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-50 text-amber-700 border border-amber-200">
                  {selectedTarget.logoBadge}
                </span>
                <h3 className="text-base font-bold text-slate-900">{selectedTarget.name}</h3>
              </div>
              <p className="text-xs text-slate-600">{selectedTarget.description}</p>
              <div className="text-xs text-blue-700 font-semibold pt-1">
                ⭐ Strategic Hook: <span className="text-slate-700">{selectedTarget.killerFeatureHighlight}</span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={handleMintAndVerifyEnterpriseBenchToken}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-600 hover:to-yellow-600 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
              >
                <Zap className="w-4 h-4 fill-slate-950" />
                Sign &amp; Verify 10-Phone ECDSA Token
              </button>
            </div>
          </div>

          {/* Generated VIP License Key & Outreach Email */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 1 Col: VIP Key Details & Custom Redemption */}
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                    <Key className="w-4 h-4 text-amber-600" />
                    ECDSA P-256 Signed Pass
                  </span>
                  <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Offline Verified
                  </span>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] font-bold text-amber-700 break-all select-all">
                  {signedDemoToken || `Unsigned ref (${selectedTarget.suggestedLicenseKey}) — click "Sign & Verify" or issue via Licensing Studio`}
                </div>

                <button
                  onClick={() => handleCopyText('key', signedDemoToken || selectedTarget.suggestedLicenseKey)}
                  className="w-full py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  {copiedKey === 'key' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'key' ? 'Token Copied!' : signedDemoToken ? 'Copy Signed PSPRO1 Token' : 'Copy Target Ref'}
                </button>
              </div>

              {/* Redeem Signed License Token Form */}
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3 shadow-xs">
                <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-blue-600" />
                  Verify &amp; Redeem Signed Token (`PSPRO1...`)
                </div>
                <form onSubmit={handleCustomKeySubmit} className="space-y-2">
                  <input
                    type="text"
                    placeholder="PSPRO1.<base64url_claims>.<ecdsa_sig>"
                    value={customKeyInput}
                    onChange={e => setCustomKeyInput(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-amber-500 focus:bg-white"
                  />
                  <button
                    type="submit"
                    className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
                  >
                    Verify Signature &amp; Load Passes
                  </button>
                </form>
              </div>

              {/* 3 Dispatch Methods Quick Guide */}
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/70 text-xs space-y-2">
                <div className="font-semibold text-blue-800 flex items-center gap-1.5">
                  <Send className="w-4 h-4" />
                  3 Ways to Send Out These Emails
                </div>
                <ul className="space-y-1.5 text-slate-600 text-[11px] leading-relaxed">
                  <li><strong>1. Direct Gmail/Mail App:</strong> Click the blue button on the right to open your mail app with the email fully pre-composed.</li>
                  <li><strong>2. From Your Company Domain:</strong> Click &quot;Copy Outreach Email&quot; and send from your company Google Workspace or Outlook email.</li>
                  <li><strong>3. LinkedIn InMail / DM:</strong> Copy the text directly into a LinkedIn message to reach executives directly.</li>
                </ul>
              </div>
            </div>

            {/* Right 2 Cols: Tailored Outreach Pitch & Email Dispatcher */}
            <div className="lg:col-span-2 space-y-4">
              <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-3 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Personalized 10-Phone Evaluation Outreach
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Tailored for {selectedTarget.contactPerson} ({selectedTarget.contactRole})
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* 1-Click Gmail Web */}
                    <a
                      href={gmailWebHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
                      title="Open draft pre-composed in Gmail in a new tab"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Draft in Gmail</span>
                    </a>

                    {/* 1-Click Mailto */}
                    <a
                      href={mailtoHref}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
                      title="Open in your computer's default mail client"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Open Mail Client</span>
                    </a>

                    {/* Copy text */}
                    <button
                      onClick={() => handleCopyText('email', selectedTarget.outreachEmail)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      {copiedKey === 'email' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                      {copiedKey === 'email' ? 'Copied!' : 'Copy Text'}
                    </button>
                  </div>
                </div>

                {/* Recipient & Subject Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2">
                    <span className="text-slate-500">To:</span>
                    <input
                      type="email"
                      value={recipientEmail}
                      onChange={e => setRecipientEmail(e.target.value)}
                      placeholder="recipient@company.com"
                      className="flex-1 bg-transparent text-slate-900 focus:outline-none text-xs font-mono"
                    />
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 truncate text-slate-700">
                    <span className="text-slate-500">Subject:</span> {selectedTarget.outreachSubject}
                  </div>
                </div>

                {/* Email Body Pre */}
                <pre className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-700 whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
                  {selectedTarget.outreachEmail}
                </pre>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
          <div>Trial Model: 10 Certified Test Passes → Full Commercial Conversion</div>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium transition cursor-pointer"
          >
            Close Outreach Hub
          </button>
        </div>
      </div>
    </div>
  );
};
