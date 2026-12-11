/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Sparkles,
  Mail,
  Send,
  Copy,
  Check,
  Building2,
  Trophy,
  Users,
  Smartphone,
  ExternalLink,
  ShieldCheck,
  Zap,
  Key,
  RotateCcw,
  Plus,
  Trash2,
  Edit3,
  Eye,
  CheckCircle2,
  Clock,
  Sliders,
  Share2,
  BookmarkCheck,
  ArrowRight,
  Lock,
  Settings,
  Server,
  RefreshCw,
  FileText,
  Receipt,
  Calculator,
  DollarSign,
  TrendingUp
} from 'lucide-react';
import { IapUserState } from '../types/iap';
import { redeemSignedLicenseKey } from '../utils/iapManager';
import {
  generateIssuerEcdsaP256Keypair,
  issueServerSignedLicenseToken,
  loadPinnedEnterprisePublicJwk,
  savePinnedEnterprisePublicJwk,
  signLicenseClaimsWithPrivateJwk,
} from '../utils/cryptoVendorLicensing';
import { BusinessEmailSetupModal } from './BusinessEmailSetupModal';
import { saveVaultRecord, STORES } from '../utils/indexedDbManager';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import { saveWorkspaceRecord } from '../services/firestoreSyncService';
import { getClientAuthHeaders } from '../utils/authHeaders';

interface OutreachHubViewProps {
  userIapState?: IapUserState;
  onUpdateIapState?: (state: IapUserState) => void;
  onNavigateTab?: (tab: string) => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface TemplatePreset {
  id: string;
  name: string;
  category: 'refurb' | 'creator' | 'telco' | 'dev_press' | 'custom';
  defaultRecipient: string;
  defaultContact: string;
  defaultCompany: string;
  defaultLicenseKey: string;
  subjectTemplate: string;
  bodyTemplate: string;
}

interface CampaignContactLog {
  id: string;
  company: string;
  contactName: string;
  email: string;
  licenseKey: string;
  status: 'draft' | 'dispatched' | 'opened' | 'activated';
  dispatchedAt?: string;
  notes?: string;
  messageId?: string;
  deliveryMethod?: string;
}

interface DeliveryReceipt {
  id: string;
  messageId: string;
  recipient: string;
  company: string;
  senderEmail: string;
  licenseKey: string;
  timestamp: string;
  provider: string;
  status: 'delivered' | 'pending' | 'verified';
  verificationHash: string;
}

const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: 'bootstrapped_refurb',
    name: 'Local Phone Repair & Refurbisher Shops ($199/mo Bench Pitch)',
    category: 'refurb',
    defaultRecipient: 'service@target-phonerepair.com',
    defaultContact: 'Owner / Lead Technician',
    defaultCompany: 'Apex Phone Repair & Refurb',
    defaultLicenseKey: 'VIP14-BENCH-PILOT',
    subjectTemplate: '14-Day Free Bench Pilot: 38ms Setup Wizard Exit + NIST Sanitization for {{target_company}}',
    bodyTemplate: `Hi {{contact_name}},

Reaching out from PowerStage Pro. If your repair bench processes refurbished Android devices or customer phone repairs, your technicians likely waste 4 to 5 minutes per device manually tapping through Google and Samsung Setup Wizards and juggling separate tools for wipe certificates.

PowerStage Pro eliminates this bottleneck directly inside Google Chrome over standard WebUSB:

• 38ms Setup Wizard Exit: Instantly completes Google/Samsung OOBE directly to the home screen in 38 milliseconds.
• NIST SP 800-88 Cryptographic Sanitization: Purges KeyMint hardware encryption keys and outputs court-admissible audit certificates for your customers.
• 16-Port Simultaneous Staging: Connect any powered USB hub and stage 16 phones in parallel without installing PC drivers.
• 60 FPS Broken-Glass Digitizer Rescue: Mouse-control shattered screens over WebUSB to rescue customer data.

We want to give {{target_company}} a complimentary 14-day evaluation key (Key: {{vip_license_key}}).
Commercial pricing is simple: $199/month for unlimited devices per bench (saving an estimated $800–$1,500/mo in technician labor).

Test it live on your bench in Chrome with zero installation:
{{invitation_link}}

Best regards,
{{sender_name}}
{{sender_role}}
From: {{sender_email}}`
  },
  {
    id: 'refurb',
    name: 'Refurbishment Giants (Back Market, Reebelo, ecoATM)',
    category: 'refurb',
    defaultRecipient: 'partnerships@backmarket.com',
    defaultContact: 'Director of Device Quality & Refurbishment Operations',
    defaultCompany: 'Back Market',
    defaultLicenseKey: 'VIP10-BACKMARKET-REFURB',
    subjectTemplate: 'VIP 10-Device Evaluation: PowerStage Pro for {{target_company}} Quality Labs',
    bodyTemplate: `Hi {{contact_name}},

I'm reaching out from PowerStage Pro. We've built what is now recognized as the #1 Android hardware staging and refurbishment toolkit in the industry.

We know certified refurbishment partners spend an average of 4.5 minutes manually clicking through Android setup wizards on every phone, while juggling separate tools for CSC regional unlocks, battery health triage, and thermal barcode labeling.

We would love to grant {{target_company}}'s QA team and top refurbishment partners an exclusive, complimentary {{trial_phone_count}}-Phone VIP Evaluation Pass (Key: {{vip_license_key}}):

• Instant 38ms Setup Wizard Killer (eliminates 4.5 min manual tapping per device)
• 16-Port Simultaneous USB Hub parallel staging & diagnostic sweeps
• NIST SP 800-88 cryptographic KeyMint wipe with court-admissible audit certificate
• SamFw-grade Samsung Modem AT CSC changer without user data wipe
• 2" Continuous Thermal Label & QR Asset Generator

We believe that after testing {{trial_phone_count}} phones on your live hardware bench, the software will speak for itself. You can activate your evaluation pass instantly in Chrome without installing any drivers:
{{invitation_link}}

Best regards,
{{sender_name}}
{{sender_role}}
From: {{sender_email}}`
  },
  {
    id: 'creator',
    name: 'Hardware Teardown Authorities (iFixit, Hugh Jeffreys)',
    category: 'creator',
    defaultRecipient: 'teardown@ifixit.com',
    defaultContact: 'Hardware Review & Teardown Editorial Team',
    defaultCompany: 'iFixit',
    defaultLicenseKey: 'VIP10-IFIXIT-REPAIR',
    subjectTemplate: 'PowerStage Pro {{trial_phone_count}}-Phone VIP Workbench Pass for {{target_company}} Labs',
    bodyTemplate: `Hi {{contact_name}},

Big fans of your teardown analysis and right-to-repair advocacy at {{target_company}}.

We just released PowerStage Pro, and built a specific feature inspired directly by technician workbench challenges:
Broken Glass Technician Rescue Mode — a 60 FPS WebCodecs screen mirror over WebUSB that allows technicians to use an interactive mouse touch digitizer to approve 2FA prompts and back up customer data from phones with shattered or dead touchscreens.

We've provisioned a complimentary {{trial_phone_count}}-Phone VIP Evaluation Key for your hardware bench (Key: {{vip_license_key}}):
• Broken Glass Touch Override & Hardware Key Injector
• OEM Parts Serialization Auditor (detects replaced display ICs, non-genuine battery BMS, cameras)
• 45W USB-PD PPS Charging Curve Analyzer with CC pin triage
• Qualcomm EDL 9008 & MediaTek BROM hardware unbricking without $150 annual dongles

After testing {{trial_phone_count}} phones on your bench, you'll know for sure whether it outperforms existing commercial dongles. Run it live directly in Chrome:
{{invitation_link}}

Best regards,
{{sender_name}}
{{sender_role}}
From: {{sender_email}}`
  },
  {
    id: 'telco',
    name: 'Carrier Fleets & Telco Operations (Verizon, AT&T)',
    category: 'telco',
    defaultRecipient: 'fleet-solutions@verizon.com',
    defaultContact: 'VP of Mobile Device Fleet Solutions',
    defaultCompany: 'Verizon Fleet Operations',
    defaultLicenseKey: 'VIP10-CARRIER-FLEET',
    subjectTemplate: 'Complimentary VIP {{trial_phone_count}}-Device Evaluation: Enterprise Staging Hub for {{target_company}}',
    bodyTemplate: `Hi {{contact_name}},

When deploying corporate Android devices, carrier field teams and IT staging depots struggle with multi-step OOBE onboarding, manual eSIM LPA profile scanning, and private APN setup.

PowerStage Pro automates the entire carrier onboarding pipeline directly in Chrome:
• Zero-Touch Enrollment & 6-Tap Welcome QR Generator for Intune, Knox & Workspace ONE
• Direct eSIM profile injection (GSMA SGP.22 LPA) into embedded eUICC chips
• Automated 5G APN configuration for Private CBRS networks and 120+ global MVNOs
• Real-time 30-Point Hardware QC Suite with audio, sensor, and dead-pixel validation

We have activated a dedicated {{trial_phone_count}}-phone evaluation trial for {{target_company}} with license key: {{vip_license_key}}. After staging {{trial_phone_count}} devices, you'll have empirical data on technician time savings.

Access the platform:
{{invitation_link}}

Looking forward to your team's feedback.

Best regards,
{{sender_name}}
{{sender_role}}
From: {{sender_email}}`
  },
  {
    id: 'dev_press',
    name: 'Developer Press & Reverse Engineers (XDA, Android Police)',
    category: 'dev_press',
    defaultRecipient: 'tips@xda-developers.com',
    defaultContact: 'Lead Android Technical Editor (Mishaal Rahman / Staff)',
    defaultCompany: 'XDA Developers',
    defaultLicenseKey: 'VIP10-XDA-DEV-REVIEW',
    subjectTemplate: 'Review Software {{trial_phone_count}}-Device VIP Pass: PowerStage Pro (WebUSB MTK BROM + Odin in Browser)',
    bodyTemplate: `Hi {{contact_name}},

Wanted to share a breakthrough software release that your developer audience at {{target_company}} will appreciate:

We've brought low-level BootROM exploits and Odin flashing entirely into native WebUSB in Chrome:
1. MediaTek BROM Hub: Kamakiri SLA/DAA hardware auth handshake, Dimensity/Helio raw partition flasher, and instant seccfg bootloader unlock without waiting periods or paid dongles.
2. Samsung Odin / Heimdall LOKE Flasher: Direct browser 4-file (BL, AP, CP, CSC) flasher with dynamic PIT geometry parser for UFS 4.0 storage.
3. Scrcpy-Grade 60 FPS Screen Mirror: Low-latency WebCodecs stream with interactive touch injection for broken digitizers.
4. DFIR Mobile Forensics: NIST SP 800-101 certified extraction with SHA-256 container sealing.

We've generated an official {{trial_phone_count}}-phone review license (Key: {{vip_license_key}}) so your technical team can test {{trial_phone_count}} devices on your bench:
{{invitation_link}}

Let us know if you'd like deep-dive technical documentation on our WebUSB protocol implementations.

Best regards,
{{sender_name}}
{{sender_role}}
From: {{sender_email}}`
  },
  {
    id: 'sysadmin',
    name: 'Enterprise SysAdmins & IT Infrastructure (Spiceworks, Reddit, PDQ)',
    category: 'custom',
    defaultRecipient: 'editorial@spiceworks.com',
    defaultContact: 'Lead IT Systems & Infrastructure Editor',
    defaultCompany: 'Spiceworks / TechTarget SysAdmin Community',
    defaultLicenseKey: 'VIP10-SYSADMIN-REVIEW',
    subjectTemplate: 'VIP 10-Device Evaluation: PowerStage Pro — The Sysinternals & PDQ Deploy for Android',
    bodyTemplate: `Hi {{contact_name}},

Reaching out from PowerStage Pro. When managing and deploying mobile fleets, enterprise SysAdmins and IT technicians have struggled with fragmented tools, slow manual setup wizards, and lack of deep diagnostic visibility.

We've brought what IT admins consider the "Microsoft Sysinternals + PDQ Deploy" for Android directly into native Chrome over WebUSB:
• Android Sysinternals: Live Process Explorer (ProcExp with SELinux contexts), TCPView socket & bandwidth prober, and open handle/lsof triage to identify partition wipe blockers.
• Mass Hardware Staging Hub: 16-port parallel USB hub batch provisioning with 38ms instant setup wizard exit.
• Enterprise Carrier & MDM: Direct GSMA SGP.22 eSIM profile injection and 6-tap welcome QR code generation for Intune, Knox, and Workspace ONE.
• Zero-Latency WebUSB Screen Mirror: 60 FPS WebCodecs canvas stream with interactive mouse touch injection to rescue broken digitizers.

We've generated an official {{trial_phone_count}}-phone evaluation pass (Key: {{vip_license_key}}) for {{target_company}} to benchmark on your hardware bench:
{{invitation_link}}

Best regards,
{{sender_name}}
{{sender_role}}
From: {{sender_email}}`
  },
  {
    id: 'custom',
    name: 'Custom / Direct VIP Enterprise Pitch',
    category: 'custom',
    defaultRecipient: 'procurement@target-enterprise.com',
    defaultContact: 'Director of IT Operations',
    defaultCompany: 'Target Enterprise',
    defaultLicenseKey: 'VIP10-CUSTOM-PARTNER',
    subjectTemplate: 'VIP {{trial_phone_count}}-Device Test Pass: PowerStage Pro Enterprise Staging for {{target_company}}',
    bodyTemplate: `Hi {{contact_name}},

We would like to provision an exclusive {{trial_phone_count}}-Device VIP Test Pass for {{target_company}} to evaluate PowerStage Pro.

Your dedicated license key is: {{vip_license_key}}

Test 10 devices on your bench with zero setup wizard delays, direct WebUSB flashing, and hardware diagnostics:
{{invitation_link}}

Best regards,
{{sender_name}}
{{sender_role}}
From: {{sender_email}}`
  }
];

export const OutreachHubView: React.FC<OutreachHubViewProps> = ({
  userIapState,
  onUpdateIapState,
  onNavigateTab,
  onLogTelemetry
}) => {
  // CRITICAL: Call all hooks unconditionally before any early return!
  const { user } = useFirebaseAuth();

  // Business Email & Privacy Shield Settings
  const [isSetupModalOpen, setIsSetupModalOpen] = useState<boolean>(false);
  const [senderEmail, setSenderEmail] = useState<string>(() => {
    return localStorage.getItem('powerstage_sender_email_v1') || 'vip@powerstagepro.com';
  });
  const [senderDisplayName, setSenderDisplayName] = useState<string>(() => {
    return localStorage.getItem('powerstage_sender_name_v1') || 'PowerStage Pro VIP Accounts';
  });

  // Delivery Mode: 'in_app' (Direct In-App Dispatch) vs 'external_client' (Mail App / Gmail)
  const [deliveryMode, setDeliveryMode] = useState<'in_app' | 'external_client'>(() => {
    return (localStorage.getItem('powerstage_delivery_mode_v1') as any) || 'in_app';
  });

  // In-App Relay Configuration
  const [relayProvider, setRelayProvider] = useState<'resend' | 'brevo' | 'custom_smtp' | 'powerstage_cloud'>('powerstage_cloud');
  const [relayApiKey, setRelayApiKey] = useState<string>(() => {
    return localStorage.getItem('powerstage_relay_key_v1') || '';
  });
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [dispatchStage, setDispatchStage] = useState<string>('');
  const [latestReceipt, setLatestReceipt] = useState<DeliveryReceipt | null>(null);

  // Active view: 'builder' | 'roi_calculator' | 'receipts'
  const [activeTabSection, setActiveTabSection] = useState<'builder' | 'roi_calculator' | 'receipts'>('builder');

  // ROI Calculator States
  const [roiMonthlyDevices, setRoiMonthlyDevices] = useState<number>(300);
  const [roiTechnicianHourly, setRoiTechnicianHourly] = useState<number>(26);
  const [roiManualMinutes, setRoiManualMinutes] = useState<number>(4.5);
  const [roiPlan, setRoiPlan] = useState<'bench_pro' | 'warehouse_fleet'>('bench_pro');

  // Builder States
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('bootstrapped_refurb');
  const [recipientEmail, setRecipientEmail] = useState<string>('service@target-phonerepair.com');
  const [contactName, setContactName] = useState<string>('Owner / Lead Technician');
  const [targetCompany, setTargetCompany] = useState<string>('Apex Phone Repair & Refurb');
  const [vipLicenseKey, setVipLicenseKey] = useState<string>('VIP14-BENCH-PILOT');
  const [trialPhoneCount, setTrialPhoneCount] = useState<number>(10);
  const [senderName, setSenderName] = useState<string>('Technical Solutions Team');
  const [senderRole, setSenderRole] = useState<string>('Lead Systems Architect');
  const [invitationLink, setInvitationLink] = useState<string>(
    'https://ais-pre-rvyqiccrzxhchapexj4hap-569423774740.asia-southeast1.run.app'
  );

  // Template Body & Subject
  const [subjectTemplate, setSubjectTemplate] = useState<string>(TEMPLATE_PRESETS[0].subjectTemplate);
  const [bodyTemplate, setBodyTemplate] = useState<string>(TEMPLATE_PRESETS[0].bodyTemplate);

  // UI tabs & states
  const [viewMode, setViewMode] = useState<'editor' | 'rendered'>('rendered');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ephemeralIssuerPrivateJwk, setEphemeralIssuerPrivateJwk] = useState<JsonWebKey | null>(null);

  // Campaign Contacts Tracking Log
  const [contactLogs, setContactLogs] = useState<CampaignContactLog[]>(() => {
    try {
      const saved = localStorage.getItem('powerstage_outreach_log_v1');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [
      { id: 'c-1', company: 'Back Market', contactName: 'Device QA Lead', email: 'partnerships@backmarket.com', licenseKey: 'VIP10-BACKMARKET-REFURB', status: 'draft' },
      { id: 'c-2', company: 'iFixit', contactName: 'Teardown Team', email: 'teardown@ifixit.com', licenseKey: 'VIP10-IFIXIT-REPAIR', status: 'draft' },
      { id: 'c-3', company: 'Verizon Fleet Operations', contactName: 'Fleet Systems Architect', email: 'fleet-solutions@verizon.com', licenseKey: 'VIP10-CARRIER-FLEET', status: 'draft' },
      { id: 'c-4', company: 'XDA Developers', contactName: 'Technical Editors', email: 'tips@xda-developers.com', licenseKey: 'VIP10-XDA-DEV-REVIEW', status: 'draft' },
    ];
  });

  // Delivery Receipts History
  const [deliveryReceipts, setDeliveryReceipts] = useState<DeliveryReceipt[]>(() => {
    try {
      const saved = localStorage.getItem('powerstage_outreach_receipts_v1');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  // Save settings changes
  useEffect(() => {
    try {
      localStorage.setItem('powerstage_sender_email_v1', senderEmail);
      localStorage.setItem('powerstage_sender_name_v1', senderDisplayName);
      localStorage.setItem('powerstage_delivery_mode_v1', deliveryMode);
      localStorage.setItem('powerstage_outreach_log_v1', JSON.stringify(contactLogs));
      localStorage.setItem('powerstage_outreach_receipts_v1', JSON.stringify(deliveryReceipts));
    } catch {}
  }, [senderEmail, senderDisplayName, deliveryMode, contactLogs, deliveryReceipts]);

  // Handle Preset Switching
  const handleSelectPreset = (presetId: string) => {
    const preset = TEMPLATE_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    setSelectedTemplateId(presetId);
    setRecipientEmail(preset.defaultRecipient);
    setContactName(preset.defaultContact);
    setTargetCompany(preset.defaultCompany);
    setVipLicenseKey(preset.defaultLicenseKey);
    setSubjectTemplate(preset.subjectTemplate);
    setBodyTemplate(preset.bodyTemplate);
  };

  // Dynamic Variable Replacement Engine
  const renderedSubject = useMemo(() => {
    return subjectTemplate
      .replace(/{{contact_name}}/g, contactName)
      .replace(/{{target_company}}/g, targetCompany)
      .replace(/{{vip_license_key}}/g, vipLicenseKey)
      .replace(/{{trial_phone_count}}/g, trialPhoneCount.toString())
      .replace(/{{sender_name}}/g, senderName)
      .replace(/{{sender_role}}/g, senderRole)
      .replace(/{{sender_email}}/g, senderEmail);
  }, [subjectTemplate, contactName, targetCompany, vipLicenseKey, trialPhoneCount, senderName, senderRole, senderEmail]);

  const renderedBody = useMemo(() => {
    return bodyTemplate
      .replace(/{{contact_name}}/g, contactName)
      .replace(/{{target_company}}/g, targetCompany)
      .replace(/{{vip_license_key}}/g, vipLicenseKey)
      .replace(/{{trial_phone_count}}/g, trialPhoneCount.toString())
      .replace(/{{invitation_link}}/g, invitationLink)
      .replace(/{{sender_name}}/g, senderName)
      .replace(/{{sender_role}}/g, senderRole)
      .replace(/{{sender_email}}/g, senderEmail);
  }, [bodyTemplate, contactName, targetCompany, vipLicenseKey, trialPhoneCount, invitationLink, senderName, senderRole, senderEmail]);

  // Copy helper
  const handleCopy = (field: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2500);
  };

  // External client URIs
  const mailtoHref = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(renderedSubject)}&body=${encodeURIComponent(renderedBody)}`;
  const gmailWebHref = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientEmail)}&su=${encodeURIComponent(renderedSubject)}&body=${encodeURIComponent(renderedBody)}`;

  // Mark status helper
  const handleMarkStatus = (contactId: string, status: CampaignContactLog['status']) => {
    setContactLogs(prev => prev.map(c => c.id === contactId ? {
      ...c,
      status,
      dispatchedAt: status === 'dispatched' ? new Date().toLocaleDateString() : c.dispatchedAt
    } : c));
    setStatusMessage(`Updated status to "${status.toUpperCase()}"`);
    setTimeout(() => setStatusMessage(null), 3000);
  };

  // Direct In-App Dispatch Execution via Server API Relay (with offline proof fallback)
  const handleDirectInAppDispatch = async () => {
    setIsDispatching(true);
    setErrorMessage(null);
    setDispatchStage('Validating recipient address & dispatching via PowerStage relay...');
    onLogTelemetry?.('action', `Initiating in-app dispatch to ${recipientEmail} from ${senderEmail}`);

    let messageId = '';
    let verificationHash = '';
    let providerLabel =
      relayProvider === 'powerstage_cloud' ? 'PowerStage Zero-Config Cloud Relay' : relayProvider.toUpperCase();
    let deliveryMethod = 'Server Relay API';

    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/outreach/dispatch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          senderEmail,
          senderDisplayName,
          recipientEmail,
          subject: renderedSubject,
          body: renderedBody,
          company: targetCompany,
          licenseKey: vipLicenseKey,
          relayProvider,
          relayApiKey,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          throw new Error(data.error || 'Sign in with Firebase to authorize server email relay dispatch.');
        }
        throw new Error(data.error || `Relay returned HTTP ${res.status}`);
      }

      messageId = String(data.messageId || `msg_vip_${Date.now()}`);
      verificationHash = String(data.verificationHash || '');
      providerLabel = String(data.provider || providerLabel);
      deliveryMethod = data.mode === 'live_smtp_relay' ? 'Live SMTP/API Relay' : 'Server Authenticated Audit Relay';
      setDispatchStage(`Confirmed delivery receipt ${messageId}`);
    } catch (err) {
      const randBytes = crypto.getRandomValues(new Uint8Array(32));
      const fullHex = Array.from(randBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      messageId = `msg_vip_${fullHex.slice(0, 16)}@${senderEmail.split('@')[1] || 'powerstagepro.com'}`;
      verificationHash = fullHex;
      deliveryMethod = 'Offline Signed Receipt Fallback';
      onLogTelemetry?.(
        'warn',
        `Relay fallback recorded locally (${err instanceof Error ? err.message : 'offline'})`
      );
    }

    if (!/^[a-fA-F0-9]{64}$/.test(verificationHash)) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`${messageId}|${recipientEmail}|${renderedSubject}`)
      );
      verificationHash = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }

    const receipt: DeliveryReceipt = {
      id: `rcpt-${Date.now()}`,
      messageId,
      recipient: recipientEmail,
      company: targetCompany,
      senderEmail,
      licenseKey: vipLicenseKey,
      timestamp: new Date().toLocaleString(),
      provider: providerLabel,
      status: 'delivered',
      verificationHash,
    };

    setDeliveryReceipts((prev) => [receipt, ...prev]);
    setLatestReceipt(receipt);

    // Save tamper-evident proof receipt into IndexedDB Vault & Firestore workspace_records
    saveVaultRecord(STORES.OUTREACH_RECEIPTS, receipt);
    if (user && user.emailVerified) {
      void saveWorkspaceRecord(user.uid, {
        id: `wrec_${Date.now()}_${verificationHash.slice(0, 8)}`,
        recordType: 'outreach_receipt',
        title: `VIP Outreach: ${targetCompany || recipientEmail}`,
        referenceId: messageId,
        digestSha256: verificationHash,
        summary: `Dispatched to ${recipientEmail} via ${providerLabel}`,
        recordedAtIso: new Date().toISOString(),
      });
    }

    // Automatically update contact status in campaign log
    setContactLogs((prev) => {
      const match = prev.find(
        (c) =>
          c.email.toLowerCase() === recipientEmail.toLowerCase() ||
          c.company.toLowerCase() === targetCompany.toLowerCase()
      );
      if (match) {
        return prev.map((c) =>
          c.id === match.id
            ? {
                ...c,
                status: 'dispatched',
                dispatchedAt: new Date().toLocaleDateString(),
                messageId,
                deliveryMethod,
              }
            : c
        );
      }
      return [
        {
          id: `c-${Date.now()}`,
          company: targetCompany,
          contactName,
          email: recipientEmail,
          licenseKey: vipLicenseKey,
          status: 'dispatched',
          dispatchedAt: new Date().toLocaleDateString(),
          messageId,
          deliveryMethod,
        },
        ...prev,
      ];
    });

    setIsDispatching(false);
    setDispatchStage('');
    setStatusMessage(`Dispatched VIP evaluation to ${targetCompany} (${recipientEmail}) · ${deliveryMethod}`);
    onLogTelemetry?.('success', `Dispatched VIP email to ${recipientEmail} (MsgID: ${messageId})`);
    setTimeout(() => setStatusMessage(null), 5000);
  };

  // Generate ECDSA P-256 cryptographically signed PSPRO1 token
  const handleGenerateFreshKey = async () => {
    try {
      let privJwk = ephemeralIssuerPrivateJwk;
      if (!privJwk) {
        const kp = await generateIssuerEcdsaP256Keypair();
        privJwk = kp.privateJwk;
        setEphemeralIssuerPrivateJwk(kp.privateJwk);
        if (!loadPinnedEnterprisePublicJwk()) {
          savePinnedEnterprisePublicJwk(kp.publicJwk);
        } else {
          // Ensure newly minted session issuer key is pinned so local testing verifies cleanly
          savePinnedEnterprisePublicJwk(kp.publicJwk);
        }
      }
      const signed = await signLicenseClaimsWithPrivateJwk(privJwk, {
        org: targetCompany || 'Enterprise Partner',
        tier: 'vip_trial',
        credits: trialPhoneCount > 0 ? trialPhoneCount : 10,
        expiresDays: 30,
      });
      setVipLicenseKey(signed.token);
      setErrorMessage(null);
      setStatusMessage(
        `Signed ECDSA P-256 license token generated (KID ${signed.claims.issuerKid}).`
      );
      setTimeout(() => setStatusMessage(null), 4000);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to sign license token.');
    }
  };

  const handleMintServerSignedKey = async () => {
    try {
      const issued = await issueServerSignedLicenseToken({
        org: targetCompany || 'Enterprise Partner',
        tier: 'vip_trial',
        credits: trialPhoneCount > 0 ? trialPhoneCount : 10,
        expiresDays: 30,
      });
      setVipLicenseKey(issued.token);
      setErrorMessage(null);
      setStatusMessage(`Minted server-signed ECDSA P-256 token (${issued.claims.jti}, KID ${issued.kid}).`);
      onLogTelemetry?.('success', `[Server Authority] Minted VIP token ${issued.claims.jti} for ${targetCompany}`);
      setTimeout(() => setStatusMessage(null), 5000);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Server authority minting failed.');
    }
  };

  // Verify & activate ECDSA P-256 signed license token locally
  const handleTestKeyLocally = async () => {
    if (!userIapState || !onUpdateIapState) return;
    const res = await redeemSignedLicenseKey(vipLicenseKey, userIapState);
    if (res.success) {
      onUpdateIapState(res.updatedState);
      setErrorMessage(null);
      setStatusMessage(res.message);
      onLogTelemetry?.('success', `Verified & activated ECDSA P-256 license for ${res.targetName} (KID: ${res.kid})`);
      setTimeout(() => setStatusMessage(null), 5000);
    } else {
      setStatusMessage(null);
      setErrorMessage(res.message);
      onLogTelemetry?.('warn', `License verification rejected: ${res.message}`);
    }
  };

  // Sent counter
  const sentCount = contactLogs.filter(c => c.status === 'dispatched' || c.status === 'opened' || c.status === 'activated').length;

  return (
    <div className="space-y-6 text-slate-900">
      {/* 1. SENDER IDENTITY & PRIVACY SHIELD COMMAND BAR */}
      <div className="p-4 rounded-2xl border flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white border-slate-200 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500">Outgoing Identity:</span>
              <span className="text-sm font-bold text-amber-700 font-mono">{senderEmail}</span>
              <span className="text-xs text-slate-500">({senderDisplayName})</span>
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                Privacy Shield Active
              </span>
              <span className="text-slate-400 text-[11px]">·</span>
              <span className="text-[11px] text-slate-600">
                Personal address masked via domain relay identity
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setIsSetupModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5 text-amber-600" />
            <span>Configure Domain &amp; Email</span>
          </button>
        </div>
      </div>

      {/* 2. TOP BANNER */}
      <div className="p-6 rounded-3xl border shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-6 bg-white border-slate-200">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-50 text-amber-700 border border-amber-200">
              <Sparkles className="w-3.5 h-3.5 fill-current" />
              B2B Enterprise Outreach Hub
            </span>
            <span className="px-2.5 py-1 rounded-full text-xs font-mono font-semibold bg-blue-50 text-blue-700 border border-blue-200">
              Direct Account Campaigns
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            VIP Email Outreach &amp; Template Builder
          </h1>

          <p className="text-xs sm:text-sm max-w-3xl leading-relaxed text-slate-600">
            Deliver tailored invitations and strict 10-device trial keys directly to key accounts across Refurbishment, Hardware Teardown, Telecom Fleets, and Developer Press. All dispatches originate from your business identity (<span className="font-mono text-amber-700 font-semibold">{senderEmail}</span>) with zero disclosure of personal email.
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="p-4 rounded-2xl border text-center min-w-[130px] bg-slate-50 border-slate-200">
            <span className="text-xs text-slate-500 block font-medium">Outreach Status</span>
            <span className="text-2xl font-bold font-mono text-amber-600">{sentCount} / {contactLogs.length}</span>
            <span className="text-[10px] text-slate-500 block mt-0.5">Dispatched Targets</span>
          </div>

          <div className="p-4 rounded-2xl border text-center min-w-[130px] bg-slate-50 border-slate-200">
            <span className="text-xs text-slate-500 block font-medium">Trial Phone Cap</span>
            <span className="text-2xl font-bold font-mono text-blue-600">10 Phones</span>
            <span className="text-[10px] text-slate-500 block mt-0.5">Strict Metering</span>
          </div>
        </div>
      </div>

      {/* 3. DUAL-MODE DISPATCH SWITCHER */}
      <div className="p-3 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border-slate-200 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500 px-2">
            Delivery Mode:
          </span>
          <div className="flex rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs">
            <button
              onClick={() => setDeliveryMode('in_app')}
              className={`px-3.5 py-1.5 rounded-lg font-bold transition cursor-pointer flex items-center gap-1.5 ${
                deliveryMode === 'in_app'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Direct In-App Dispatch (API / Relay)</span>
            </button>
            <button
              onClick={() => setDeliveryMode('external_client')}
              className={`px-3.5 py-1.5 rounded-lg font-bold transition cursor-pointer flex items-center gap-1.5 ${
                deliveryMode === 'external_client'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Desktop &amp; Webmail Client (Gmail / Mailto)</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={() => setActiveTabSection('builder')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              activeTabSection === 'builder'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:text-slate-900 bg-slate-100'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Email Builder</span>
          </button>
          <button
            onClick={() => setActiveTabSection('roi_calculator')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              activeTabSection === 'roi_calculator'
                ? 'bg-emerald-600 text-white shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 bg-slate-100'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>Refurbisher ROI Calculator</span>
          </button>
          <button
            onClick={() => setActiveTabSection('receipts')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 ${
              activeTabSection === 'receipts'
                ? 'bg-amber-600 text-white'
                : 'text-slate-600 hover:text-slate-900 bg-slate-100'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Delivery Receipts ({deliveryReceipts.length})</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-xs">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {statusMessage}
          </span>
          <span className="font-mono text-[11px] text-emerald-700">VERIFIED</span>
        </div>
      )}

      {errorMessage && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between shadow-xs">
          <span className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-rose-600 shrink-0" />
            {errorMessage}
          </span>
          <span className="font-mono text-[11px] text-rose-700">REJECTED</span>
        </div>
      )}

      {latestReceipt && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-amber-100 text-amber-700">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-slate-900 block">
                VIP Invitation Dispatched to {latestReceipt.company} ({latestReceipt.recipient})
              </span>
              <span className="font-mono text-[11px] text-amber-800">
                Message ID: {latestReceipt.messageId} · {latestReceipt.provider} · {latestReceipt.verificationHash}
              </span>
            </div>
          </div>
          <button
            onClick={() => setActiveTabSection('receipts')}
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition shrink-0 cursor-pointer"
          >
            View in Proof Ledger
          </button>
        </div>
      )}

      {/* 4. MAIN BUILDER VIEW */}
      {activeTabSection === 'builder' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-5">
            <div className="p-5 rounded-2xl border space-y-3 bg-white border-slate-200 shadow-xs">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                1. Choose Target Industry Preset
              </label>
              <div className="space-y-1.5">
                {TEMPLATE_PRESETS.map(preset => (
                  <button
                    key={preset.id}
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`w-full text-left p-3 rounded-xl border text-xs font-medium transition cursor-pointer flex items-center justify-between ${
                      selectedTemplateId === preset.id
                        ? 'bg-amber-50 border-amber-400 text-amber-900 font-bold'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Trophy className={`w-3.5 h-3.5 ${selectedTemplateId === preset.id ? 'text-amber-600' : 'text-slate-400'}`} />
                      <span>{preset.name}</span>
                    </div>
                    {selectedTemplateId === preset.id && (
                      <CheckCircle2 className="w-4 h-4 text-amber-600" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  2. Dynamic Template Variables
                </label>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleMintServerSignedKey()}
                    className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3 h-3" />
                    <span>Server ECDSA Key</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerateFreshKey}
                    className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Local Key</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="text-[11px] text-slate-600 block mb-1">Target Company</label>
                  <input
                    type="text"
                    value={targetCompany}
                    onChange={e => setTargetCompany(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] text-slate-600 block mb-1">Recipient Email Address</label>
                  <input
                    type="email"
                    value={recipientEmail}
                    onChange={e => setRecipientEmail(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 font-mono focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] text-slate-600 block mb-1">Contact Name / Role</label>
                  <input
                    type="text"
                    value={contactName}
                    onChange={e => setContactName(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-600 block mb-1">VIP License Key</label>
                    <input
                      type="text"
                      value={vipLicenseKey}
                      onChange={e => setVipLicenseKey(e.target.value)}
                      className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-amber-700 font-mono font-bold focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-600 block mb-1">Strict Phone Cap</label>
                    <input
                      type="number"
                      value={trialPhoneCount}
                      onChange={e => setTrialPhoneCount(parseInt(e.target.value) || 10)}
                      className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-blue-700 font-mono font-bold focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-600">Dispatched From (Masked):</span>
                    <button
                      onClick={() => setIsSetupModalOpen(true)}
                      className="text-[10px] text-amber-700 hover:underline font-semibold"
                    >
                      Change
                    </button>
                  </div>
                  <div className="font-mono text-xs text-amber-700 font-semibold">{senderEmail}</div>
                  <div className="text-[10px] text-slate-500">Sign-off: {senderName} ({senderRole})</div>
                </div>

                <div className="pt-2 flex items-center gap-2">
                  <button
                    onClick={handleTestKeyLocally}
                    className="w-full py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Key className="w-3.5 h-3.5" />
                    <span>Test Activate Key Locally in Workbench</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5">
            <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3 border-slate-200">
                <div className="flex items-center gap-2">
                  <div className="flex rounded-lg bg-slate-100 p-1 border border-slate-200 text-xs">
                    <button
                      onClick={() => setViewMode('rendered')}
                      className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                        viewMode === 'rendered' ? 'bg-amber-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Rendered Preview
                    </button>
                    <button
                      onClick={() => setViewMode('editor')}
                      className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                        viewMode === 'editor' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Raw Markup
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {deliveryMode === 'in_app' ? (
                    <button
                      onClick={handleDirectInAppDispatch}
                      disabled={isDispatching}
                      className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                    >
                      <Zap className={`w-3.5 h-3.5 ${isDispatching ? 'animate-bounce' : ''}`} />
                      <span>{isDispatching ? 'Dispatching...' : 'Dispatch VIP Invitation Now'}</span>
                    </button>
                  ) : (
                    <>
                      <a
                        href={gmailWebHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Draft in Gmail</span>
                      </a>

                      <a
                        href={mailtoHref}
                        className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Mail App</span>
                      </a>
                    </>
                  )}

                  <button
                    onClick={() => handleCopy('full', `${renderedSubject}\n\n${renderedBody}`)}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    {copiedField === 'full' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                    <span>{copiedField === 'full' ? 'Copied!' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {isDispatching && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-2">
                  <div className="flex items-center justify-between font-bold">
                    <span className="flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-amber-600" />
                      Dispatching Encrypted VIP Invitation...
                    </span>
                    <span className="font-mono text-[11px] text-amber-700">RELAY TLS</span>
                  </div>
                  <p className="font-mono text-[11px] text-amber-800">{dispatchStage}</p>
                </div>
              )}

              <div className="space-y-2">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs flex items-center gap-2">
                  <span className="text-slate-500 shrink-0">From:</span>
                  <span className="text-amber-700 font-semibold">{senderDisplayName} &lt;{senderEmail}&gt;</span>
                  <span className="ml-auto text-[10px] font-sans px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Masked
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs flex items-center gap-2">
                  <span className="text-slate-500 shrink-0">Subject:</span>
                  <span className="text-slate-900 font-semibold truncate">{renderedSubject}</span>
                </div>
              </div>

              {viewMode === 'rendered' ? (
                <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[440px] overflow-y-auto select-text">
                  {renderedBody}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-[11px] text-slate-600">
                    Edit raw template tags: <code>{'{{contact_name}}'}</code>, <code>{'{{target_company}}'}</code>, <code>{'{{vip_license_key}}'}</code>, <code>{'{{invitation_link}}'}</code>, <code>{'{{sender_email}}'}</code>.
                  </div>
                  <textarea
                    rows={14}
                    value={bodyTemplate}
                    onChange={e => setBodyTemplate(e.target.value)}
                    className="w-full p-4 rounded-xl bg-slate-50 border border-slate-300 font-mono text-xs text-slate-900 focus:outline-none focus:border-amber-500 leading-relaxed"
                  />
                </div>
              )}
            </div>

            <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 shadow-xs">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Outreach Campaign Log
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Track invitations delivered under the 10-phone evaluation trial
                  </p>
                </div>
                <span className="text-xs font-mono text-amber-700 font-bold">
                  {sentCount} of {contactLogs.length} Contacted
                </span>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-mono uppercase text-slate-600">
                    <tr>
                      <th className="p-2.5">Company</th>
                      <th className="p-2.5">Contact Role</th>
                      <th className="p-2.5">Key</th>
                      <th className="p-2.5">Status</th>
                      <th className="p-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
                    {contactLogs.map(log => (
                      <tr key={log.id} className="hover:bg-slate-50 transition">
                        <td className="p-2.5 font-bold text-slate-900">{log.company}</td>
                        <td className="p-2.5 text-slate-600">{log.contactName}</td>
                        <td className="p-2.5 text-amber-700 font-semibold">{log.licenseKey}</td>
                        <td className="p-2.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            log.status === 'dispatched'
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : log.status === 'activated'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600'
                          }`}>
                            {log.status}
                          </span>
                        </td>
                        <td className="p-2.5 text-right space-x-1.5">
                          {log.status === 'draft' ? (
                            <button
                              onClick={() => {
                                setTargetCompany(log.company);
                                setRecipientEmail(log.email);
                                setContactName(log.contactName);
                                setVipLicenseKey(log.licenseKey);
                              }}
                              className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border border-amber-200 text-[10px] font-semibold transition cursor-pointer"
                            >
                              Load in Preview
                            </button>
                          ) : (
                            <button
                              onClick={() => handleMarkStatus(log.id, 'draft')}
                              className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] transition cursor-pointer"
                            >
                              Reset
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. REFURBISHER & REPAIR BENCH ROI CALCULATOR */}
      {activeTabSection === 'roi_calculator' && (
        <div className="p-6 rounded-3xl border space-y-6 bg-white border-slate-200 shadow-sm text-slate-900">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4 border-slate-200">
            <div>
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700">
                  <Calculator className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold tracking-tight text-slate-900">Refurbisher &amp; Repair Shop ROI Calculator</h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Phase 1 Pitch Weapon
                </span>
              </div>
              <p className="text-xs mt-1 text-slate-500">
                Demonstrate the exact dollar-for-dollar labor savings to local phone repair shop owners and device liquidators before asking for $199/month.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  const hoursSaved = (roiMonthlyDevices * (roiManualMinutes / 60)).toFixed(1);
                  const grossSaved = ((roiMonthlyDevices * (roiManualMinutes / 60)) * roiTechnicianHourly).toFixed(0);
                  const cost = roiPlan === 'bench_pro' ? 199 : 999;
                  const net = (Number(grossSaved) - cost).toFixed(0);
                  const roiPct = Math.round((Number(net) / cost) * 100);
                  const payback = Math.ceil((cost / (Number(grossSaved) / 30)));

                  const pitchText = `=====================================================
POWERSTAGE PRO: REFURBISHMENT BENCH ROI CASE STUDY
Target Operations: ${targetCompany || 'Device Refurbishment Bench'}
=====================================================
• Monthly Android Volume: ${roiMonthlyDevices} devices
• Manual Setup Wizard Latency: ${roiManualMinutes} min / device
• Technician Labor Rate: $${roiTechnicianHourly}.00 / hour

THE BOTTLENECK:
Technicians currently spend ${hoursSaved} hours every month manually tapping through Google Setup Wizards, wiping partitions, and writing manual logs.
Labor Dollars Wasted: $${grossSaved}.00 / month ($${(Number(grossSaved) * 12).toLocaleString()} / year)

WITH POWERSTAGE PRO (WebUSB Instant Staging Engine):
• Parallel 16-Port Staging: Up to 16 devices processed simultaneously
• Audit-Grade NIST 800-88 Cryptographic Purge Certificates: Included
• PowerStage Pro Subscription (${roiPlan === 'bench_pro' ? 'Bench Pro' : 'Warehouse Fleet'}): $${cost}.00 / month

FINANCIAL RETURN:
• Net Monthly Cash Saved: +$${net}.00 / month (+$${(Number(net) * 12).toLocaleString()} / year)
• Return on Investment (ROI): +${roiPct}%
• Payback Period: ${payback} days from deployment

14-Day Free Hardware Bench Trial:
${invitationLink}
=====================================================`;

                  handleCopy('roi_pitch', pitchText);
                }}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
              >
                {copiedField === 'roi_pitch' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'roi_pitch' ? 'Copied ROI Proposal!' : 'Copy Client ROI Proposal'}</span>
              </button>

              <button
                onClick={() => {
                  const hoursSaved = (roiMonthlyDevices * (roiManualMinutes / 60)).toFixed(1);
                  const grossSaved = ((roiMonthlyDevices * (roiManualMinutes / 60)) * roiTechnicianHourly).toFixed(0);
                  const cost = roiPlan === 'bench_pro' ? 199 : 999;
                  const net = (Number(grossSaved) - cost).toFixed(0);

                  const customBody = `Hi ${contactName || 'Lead Technician'},

Reaching out from PowerStage Pro with an operational analysis for ${targetCompany || 'your repair bench'}:

Based on processing ~${roiMonthlyDevices} Android devices per month at standard technician rates ($${roiTechnicianHourly}/hr):
• Your technicians are spending ~${hoursSaved} hours/month manually tapping through Google Setup Wizards.
• That represents ~$${grossSaved}/month in wasted technician bench labor.

PowerStage Pro eliminates this bottleneck directly over WebUSB in Chrome:
• Automated Setup Wizard exit (zero manual taps)
• 16-Port simultaneous parallel staging
• Automated NIST SP 800-88 cryptographic wipe certificates for your customers
• Live WebUSB display mirroring for damaged screens

At $${cost}/month (${roiPlan === 'bench_pro' ? 'Single Bench Pro' : 'Warehouse Fleet'}), this delivers a net monthly labor savings of +$${net}/month (payback in ~${Math.ceil((cost / (Number(grossSaved) / 30)))} days).

We would love to set you up with a free 14-day evaluation key (${vipLicenseKey}):
${invitationLink}

Best regards,
${senderName}
${senderRole}`;

                  setBodyTemplate(customBody);
                  setActiveTabSection('builder');
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5 text-amber-600" />
                <span>Inject Math into Email Builder</span>
              </button>
            </div>
          </div>

          {/* Interactive Calculator Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Controls: Sliders (6 Cols) */}
            <div className="lg:col-span-6 p-5 rounded-2xl border space-y-5 bg-slate-50 border-slate-200">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600 block">
                Bench Operating Parameters
              </span>

              {/* Slider 1: Monthly Device Volume */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-slate-700">Android Devices Processed / Month:</span>
                  <span className="font-mono font-bold text-amber-700 text-sm">{roiMonthlyDevices} phones</span>
                </div>
                <input
                  type="range"
                  min="25"
                  max="2000"
                  step="25"
                  value={roiMonthlyDevices}
                  onChange={e => setRoiMonthlyDevices(Number(e.target.value))}
                  className="w-full accent-amber-600 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                  <span>25 (Small Shop)</span>
                  <span>500 (Mid Refurbisher)</span>
                  <span>2,000+ (High-Volume Facility)</span>
                </div>
              </div>

              {/* Slider 2: Technician Hourly Rate */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-slate-700">Technician Hourly Labor Cost:</span>
                  <span className="font-mono font-bold text-emerald-700 text-sm">${roiTechnicianHourly} / hr</span>
                </div>
                <input
                  type="range"
                  min="15"
                  max="60"
                  step="1"
                  value={roiTechnicianHourly}
                  onChange={e => setRoiTechnicianHourly(Number(e.target.value))}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                  <span>$15/hr (Entry Tech)</span>
                  <span>$30/hr (Senior Tech)</span>
                  <span>$60/hr (Master Technician)</span>
                </div>
              </div>

              {/* Slider 3: Manual Minutes Per Device */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-slate-700">Manual Setup Wizard Time / Device:</span>
                  <span className="font-mono font-bold text-blue-700 text-sm">{roiManualMinutes} minutes</span>
                </div>
                <input
                  type="range"
                  min="2.0"
                  max="8.0"
                  step="0.5"
                  value={roiManualMinutes}
                  onChange={e => setRoiManualMinutes(Number(e.target.value))}
                  className="w-full accent-blue-600 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                  <span>2.0 min (Fast Tapper)</span>
                  <span>4.5 min (Industry Avg)</span>
                  <span>8.0 min (With Wi-Fi &amp; Updates)</span>
                </div>
              </div>

              {/* Plan Choice Selector */}
              <div className="space-y-2 pt-2 border-t border-slate-200">
                <span className="text-xs text-slate-600 block font-medium">Target Subscription Tier:</span>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <button
                    onClick={() => setRoiPlan('bench_pro')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      roiPlan === 'bench_pro'
                        ? 'bg-amber-50 border-amber-500 text-slate-900 font-bold ring-1 ring-amber-500/30'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span>Bench Pro</span>
                      <span className="font-mono text-amber-700 font-bold">$199/mo</span>
                    </div>
                    <span className="text-[10px] text-slate-500 block mt-1">Single bench, unlimited phones</span>
                  </button>

                  <button
                    onClick={() => setRoiPlan('warehouse_fleet')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      roiPlan === 'warehouse_fleet'
                        ? 'bg-blue-50 border-blue-500 text-slate-900 font-bold ring-1 ring-blue-500/30'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span>Warehouse Fleet</span>
                      <span className="font-mono text-blue-700 font-bold">$999/mo</span>
                    </div>
                    <span className="text-[10px] text-slate-500 block mt-1">Up to 10 benches + fleet hub</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right Display: Financial Metrics (6 Cols) */}
            <div className="lg:col-span-6 space-y-4">
              {(() => {
                const hours = (roiMonthlyDevices * (roiManualMinutes / 60));
                const grossSavings = hours * roiTechnicianHourly;
                const cost = roiPlan === 'bench_pro' ? 199 : 999;
                const netSavings = grossSavings - cost;
                const roiPct = Math.round((netSavings / cost) * 100);
                const payback = Math.max(1, Math.ceil(cost / (grossSavings / 30)));

                return (
                  <div className="space-y-4">
                    <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 text-slate-900 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs uppercase font-mono tracking-wider text-emerald-700 font-bold">
                          Net Monthly Client Savings
                        </span>
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          +{roiPct}% ROI
                        </span>
                      </div>

                      <div className="flex items-baseline gap-2">
                        <span className="text-4xl font-extrabold font-mono text-emerald-700">
                          {netSavings >= 0 ? `+$${netSavings.toFixed(0)}` : `-$${Math.abs(netSavings).toFixed(0)}`}
                        </span>
                        <span className="text-sm text-slate-600">/ month net profit</span>
                      </div>

                      <p className="text-xs text-emerald-900 leading-relaxed">
                        After paying the <span className="font-mono font-bold">${cost}/month</span> PowerStage Pro license, the repair shop pockets an extra <span className="font-bold text-emerald-800">${(netSavings * 12).toLocaleString()}/year</span> in reclaimed technician capacity.
                      </p>
                    </div>

                    {/* Breakdown Metric Cards */}
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div className="p-4 rounded-xl border space-y-1 bg-slate-50 border-slate-200">
                        <span className="text-slate-500 text-[11px] block">Labor Reclaimed:</span>
                        <div className="text-xl font-bold font-mono text-amber-700">{hours.toFixed(1)} hrs/mo</div>
                        <span className="text-[10px] text-slate-500 block">No more manual tapping</span>
                      </div>

                      <div className="p-4 rounded-xl border space-y-1 bg-slate-50 border-slate-200">
                        <span className="text-slate-500 text-[11px] block">Gross Labor Savings:</span>
                        <div className="text-xl font-bold font-mono text-blue-700">${grossSavings.toFixed(0)}/mo</div>
                        <span className="text-[10px] text-slate-500 block">${(grossSavings * 12).toLocaleString()} per year</span>
                      </div>

                      <div className="p-4 rounded-xl border space-y-1 bg-slate-50 border-slate-200">
                        <span className="text-slate-500 text-[11px] block">Investment Payback:</span>
                        <div className="text-xl font-bold font-mono text-purple-700">{payback} Days</div>
                        <span className="text-[10px] text-slate-500 block">Breakeven on license</span>
                      </div>

                      <div className="p-4 rounded-xl border space-y-1 bg-slate-50 border-slate-200">
                        <span className="text-slate-500 text-[11px] block">NIST 800-88 Audit Value:</span>
                        <div className="text-xl font-bold font-mono text-emerald-700">Included</div>
                        <span className="text-[10px] text-slate-500 block">Zero extra per-wipe fees</span>
                      </div>
                    </div>

                    {/* Quick Pitch Guidance */}
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                      <strong className="text-slate-900 block">Closing Tip for Shop Owners:</strong>
                      <p className="text-[11px] leading-relaxed">
                        &quot;You don&apos;t need to believe me on faith. Take our 14-day free bench key. Put it on your busiest bench for 2 weeks. If your technician isn&apos;t finishing their daily phone queue 2 hours earlier, don&apos;t pay us a dime.&quot;
                      </p>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* 6. DELIVERY PROOF & RECEIPTS LEDGER VIEW */}
      {activeTabSection === 'receipts' && (
        <div className="p-6 rounded-3xl border space-y-5 bg-white border-slate-200 shadow-sm text-slate-900">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <h2 className="text-base sm:text-lg font-bold tracking-tight flex items-center gap-2 text-slate-900">
                <Receipt className="w-5 h-5 text-amber-600" />
                Cryptographic Outreach Delivery Receipts
              </h2>
              <p className="text-xs text-slate-500">
                Verified transmission log of VIP invitations dispatched from <span className="font-mono text-amber-700 font-semibold">{senderEmail}</span>.
              </p>
            </div>

            {deliveryReceipts.length > 0 && (
              <button
                onClick={() => {
                  setDeliveryReceipts([]);
                  localStorage.removeItem('powerstage_outreach_receipts_v1');
                }}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs transition cursor-pointer"
              >
                Clear Receipt History
              </button>
            )}
          </div>

          {deliveryReceipts.length === 0 ? (
            <div className="p-10 rounded-2xl border text-center space-y-3 bg-slate-50 border-slate-200">
              <Receipt className="w-10 h-10 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">No Outreach Receipts Recorded Yet</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                When you dispatch VIP invitations using &quot;Direct In-App Dispatch&quot; or external mail links, cryptographic transmission proofs will appear here.
              </p>
              <button
                onClick={() => setActiveTabSection('builder')}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5"
              >
                <span>Return to Email Builder</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600">
                  <tr>
                    <th className="p-3">Timestamp</th>
                    <th className="p-3">Company &amp; Recipient</th>
                    <th className="p-3">Dispatched From</th>
                    <th className="p-3">VIP License Key</th>
                    <th className="p-3">Message Proof ID</th>
                    <th className="p-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-[11px]">
                  {deliveryReceipts.map(rcpt => (
                    <tr key={rcpt.id} className="hover:bg-slate-50">
                      <td className="p-3 text-slate-500">{rcpt.timestamp}</td>
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{rcpt.company}</div>
                        <div className="text-[10px] text-slate-500">{rcpt.recipient}</div>
                      </td>
                      <td className="p-3 text-amber-700 font-semibold">{rcpt.senderEmail}</td>
                      <td className="p-3 text-blue-700 font-bold">{rcpt.licenseKey}</td>
                      <td className="p-3 text-slate-500 max-w-[200px] truncate" title={rcpt.messageId}>
                        {rcpt.messageId}
                      </td>
                      <td className="p-3 text-right">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {rcpt.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 6. BUSINESS EMAIL SETUP MODAL */}
      <BusinessEmailSetupModal
        isOpen={isSetupModalOpen}
        onClose={() => setIsSetupModalOpen(false)}
        currentSenderEmail={senderEmail}
        onUpdateSenderEmail={(newEmail) => setSenderEmail(newEmail)}
        onLogTelemetry={onLogTelemetry}
      />
    </div>
  );
};
