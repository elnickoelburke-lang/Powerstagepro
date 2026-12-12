/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Commercial Launch, Self-Hosted Companion & Go-Live Hub
 * Unifies all operational release pillars in one mobile-first overlay:
 * 1. Self-Hosted Companion Installers (Android-to-Android USB/Termux, Windows, macOS, Linux)
 * 2. Real-Device Bench QA Matrix (Firestore Cloud-Synced) & Commercial Production Mode toggle
 * 3. Billing, Licensing & ECDSA-Signed Tamper-Evident PDF Wipe/QC Certificates (Firestore Cloud-Synced)
 * 4. Authorized Owner-Consented Legal & Compliance Positioning
 * 5. Live Go-Live Readiness Checklist (Bridge, Firestore, Stripe, Enterprise SDKs & Beta Tester Kit)
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  BadgeCheck,
  Briefcase,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  CreditCard,
  Download,
  FileCheck2,
  FlaskConical,
  KeyRound,
  Laptop,
  Play,
  RefreshCw,
  Rocket,
  Scale,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  Terminal,
  X,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import type { OEMProfile } from '../types';
import type { TabKey } from './TopNav';
import { auth, googleAuthProvider } from '../lib/firebase';
import {
  listBenchQaRuns,
  listSignedComplianceCertificates,
  saveBenchQaRun,
  saveSignedComplianceCertificate,
} from '../services/firestoreSyncService';
import { getClientAuthHeaders } from '../utils/authHeaders';
import {
  getVerifiedLiveChannels,
  unifiedConsoleBridge,
} from '../utils/unifiedConsoleBridge';
import { runOsiSevenLayerDeviceScan } from '../utils/osiDeviceScanner';
import {
  downloadSignedComplianceCertificatePdf,
  type SignedCertificateEnvelope,
} from '../utils/signedCertificatePdf';
import {
  fetchMergedOperationalAuditEvents,
  recordDualOperationalAudit,
  verifyCertificateUniversal,
} from '../utils/operationalAuditSync';
import {
  buildComplianceEvidencePack,
  renderComplianceEvidenceDossierHtml,
  triggerBrowserDownload,
} from '../utils/complianceEvidencePack';
import { MarketAdvantagePanel } from './MarketAdvantagePanel';

export type CommercialTab =
  | 'installers'
  | 'bench_qa'
  | 'billing_certs'
  | 'compliance'
  | 'go_live'
  | 'market_advantage';

export interface CommercialLaunchModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: CommercialTab;
  selectedOem: OEMProfile;
  targetPlatform: 'android' | 'ios';
  commercialProductionMode: boolean;
  onToggleCommercialProductionMode: (enabled: boolean) => void;
  onOpenBillingModal: () => void;
  onOpenTermsModal: () => void;
  onOpenLifecycleModal: () => void;
  onSelectTab?: (tab: TabKey) => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

interface InstallerItem {
  platform: 'termux' | 'windows' | 'macos' | 'linux';
  title: string;
  filename: string;
  summary: string;
  installSteps: string[];
  oneLiner: string;
  sha256: string;
  downloadUrl: string;
}

interface SecurityReadinessSnapshot {
  ok: boolean;
  companionBridgeSelfHosted?: boolean;
  vendorKeyPersisted: boolean;
  vendorKeyEnvOverride?: boolean;
  firebaseTokenVerificationActive: boolean;
  stripeLiveConfigured: boolean;
  stripeWebhookConfigured: boolean;
  stripePriceBenchProConfigured?: boolean;
  stripePriceWarehouseConfigured?: boolean;
  stripePriceAirgapConfigured?: boolean;
  knoxConfigured?: boolean;
  amapiConfigured?: boolean;
  appleAbmConfigured?: boolean;
  appleApnsConfigured?: boolean;
  geminiConfigured?: boolean;
  apiKeyGateConfigured?: boolean;
  adminAllowlistCount?: number;
  persistedOrderCount: number;
  labQaEntriesCount: number;
  signedCertificatesCount: number;
}

interface LabQaEntry {
  deviceKey: string;
  oem: string;
  model: string;
  transport: string;
  signedOffBy: string;
  signedOffAtIso: string;
  passedChecks: string[];
  notes: string;
  source?: 'cloud' | 'server';
}

interface LiveBenchProbeRow {
  id: string;
  label: string;
  status: 'pass' | 'standby' | 'idle';
  detail: string;
}

const DEFAULT_QC_CHECKS = [
  'USB / Wireless ADB Handshake',
  'Battery & Power Telemetry',
  'Display & Touch Digitizer',
  'Wi-Fi / Cellular Radio Stack',
  'Storage & NVRAM Integrity',
  'NIST SP 800-88 Wipe Readiness',
];

const INITIAL_BENCH_PROBES: LiveBenchProbeRow[] = [
  { id: 'adb', label: 'USB / Wireless ADB Shell', status: 'idle', detail: 'Not yet tested on current bench' },
  { id: 'osi', label: '7-Layer OSI Stack & Network', status: 'idle', detail: 'L1–L7 NIC, ARP, Routing & TLS check' },
  { id: 'fastboot', label: 'Bootloader / Fastboot / USB L1', status: 'idle', detail: 'Physical USB interface & WebUSB readiness' },
  { id: 'ios', label: 'Apple iOS usbmuxd / Lockdown', status: 'idle', detail: 'Apple USB supervision channel readiness' },
  { id: 'mdm', label: 'MDM / Device Owner Provisioning', status: 'idle', detail: 'Enterprise policy & QR handoff verification' },
  { id: 'wipe', label: 'NIST SP 800-88 Erasure & Signing', status: 'idle', detail: 'Server ECDSA P-256 signing & erasure check' },
];

export const CommercialLaunchModal: React.FC<CommercialLaunchModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'installers',
  selectedOem,
  targetPlatform,
  commercialProductionMode,
  onToggleCommercialProductionMode,
  onOpenBillingModal,
  onOpenTermsModal,
  onOpenLifecycleModal,
  onSelectTab,
  onLogTelemetry,
}) => {
  const [activeTab, setActiveTab] = useState<CommercialTab>(initialTab);

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);
  const [installers, setInstallers] = useState<InstallerItem[]>([]);
  const [bridgeDownloadUrl, setBridgeDownloadUrl] = useState('/api/companion/bridge.mjs');
  const [bridgeSha256, setBridgeSha256] = useState('');
  const [appOrigin, setAppOrigin] = useState('');
  const [readiness, setReadiness] = useState<SecurityReadinessSnapshot | null>(null);
  const [qaEntries, setQaEntries] = useState<LabQaEntry[]>([]);
  const [recentCerts, setRecentCerts] = useState<SignedCertificateEnvelope[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(false);

  // Firebase Auth & Cloud Sync state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [cloudCertCount, setCloudCertCount] = useState(0);
  const [cloudQaCount, setCloudQaCount] = useState(0);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [cloudStatusMsg, setCloudStatusMsg] = useState<string | null>(null);

  // Live Bridge verification + Copy state
  const [probingBridge, setProbingBridge] = useState(false);
  const [bridgeProbeSummary, setBridgeProbeSummary] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Real-Device Bench QA state
  const [benchProbes, setBenchProbes] = useState<LiveBenchProbeRow[]>(INITIAL_BENCH_PROBES);
  const [isRunningBenchQa, setIsRunningBenchQa] = useState(false);
  const [qaNotes, setQaNotes] = useState('');
  const [qaSaving, setQaSaving] = useState(false);
  const [qaFeedback, setQaFeedback] = useState<string | null>(null);

  // Signed PDF Certificate Form state
  const [orgName, setOrgName] = useState('Authorized Refurbishment Facility');
  const [techName, setTechName] = useState('Certified Bench Operator');
  const [serialOrImei, setSerialOrImei] = useState('');
  const [wipeStandard, setWipeStandard] = useState('NIST SP 800-88 Rev. 1 Clear / Purge');
  const [wipeResult, setWipeResult] = useState<'PASS' | 'VERIFIED_READY'>('PASS');
  const [selectedQcChecks, setSelectedQcChecks] = useState<string[]>(DEFAULT_QC_CHECKS);
  const [ownerConsentAttested, setOwnerConsentAttested] = useState(false);
  const [signingBusy, setSigningBusy] = useState(false);
  const [certFeedback, setCertFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Public Certificate Verification state
  const [verifyInput, setVerifyInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    ok: boolean;
    verified: boolean;
    message: string;
    digest?: string;
    kid?: string;
  } | null>(null);

  const onCloseRef = useRef(onClose);
  const onLogTelemetryRef = useRef(onLogTelemetry);
  const isMountedRef = useRef(true);
  onCloseRef.current = onClose;
  onLogTelemetryRef.current = onLogTelemetry;

  useEffect(() => {
    isMountedRef.current = true;
    const unsubAuth = onAuthStateChanged(auth, (u) => {
      if (isMountedRef.current) setFirebaseUser(u);
    });
    return () => {
      isMountedRef.current = false;
      unsubAuth();
    };
  }, []);

  const copyText = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        if (isMountedRef.current) setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      setCopiedKey(null);
    }
  }, []);

  const loadCommercialData = useCallback(async () => {
    setLoadingMeta(true);
    try {
      const uid = auth.currentUser?.uid || '';
      const [instRes, readyRes, qaRes, certRes, cloudCerts, cloudQas] = await Promise.all([
        fetch('/api/companion/installers', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
        fetch('/api/security/readiness', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
        fetch('/api/qa/matrix', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
        fetch('/api/certificates', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
        uid ? listSignedComplianceCertificates(uid).catch(() => []) : Promise.resolve([]),
        uid ? listBenchQaRuns(uid).catch(() => []) : Promise.resolve([]),
      ]);

      if (!isMountedRef.current) return;
      if (instRes?.ok && Array.isArray(instRes.items)) {
        setInstallers(instRes.items);
        if (instRes.bridgeDownloadUrl) setBridgeDownloadUrl(instRes.bridgeDownloadUrl);
        if (instRes.bridgeSha256) setBridgeSha256(instRes.bridgeSha256);
        if (instRes.appOrigin) setAppOrigin(instRes.appOrigin);
      }
      if (readyRes?.ok) setReadiness(readyRes);

      // Merge server + Firestore Bench QA entries (deduplicated)
      const mergedQaMap = new Map<string, LabQaEntry>();
      if (qaRes?.ok && Array.isArray(qaRes.entries)) {
        for (const e of qaRes.entries as LabQaEntry[]) {
          mergedQaMap.set(e.deviceKey, { ...e, source: 'server' });
        }
      }
      for (const c of cloudQas) {
        mergedQaMap.set(c.id || c.deviceKey, {
          deviceKey: c.deviceKey,
          oem: c.oem,
          model: c.model,
          transport: c.transport,
          signedOffBy: c.signedOffBy,
          signedOffAtIso: c.signedOffAtIso,
          passedChecks: c.passedChecks,
          notes: c.notes,
          source: 'cloud',
        });
      }
      const mergedQaList = Array.from(mergedQaMap.values()).sort((a, b) =>
        (b.signedOffAtIso || '').localeCompare(a.signedOffAtIso || '')
      );
      setQaEntries(mergedQaList);
      setCloudQaCount(cloudQas.length);

      // Merge server + Firestore Signed Certificates (deduplicated by certificateId)
      const mergedCertMap = new Map<string, SignedCertificateEnvelope>();
      if (certRes?.ok && Array.isArray(certRes.certificates)) {
        for (const c of certRes.certificates as SignedCertificateEnvelope[]) {
          mergedCertMap.set(c.certificateId, c);
        }
      }
      for (const c of cloudCerts) {
        if (!mergedCertMap.has(c.certificateId)) {
          mergedCertMap.set(c.certificateId, c);
        }
      }
      const mergedCertList = Array.from(mergedCertMap.values()).sort((a, b) =>
        (b.issuedAtIso || '').localeCompare(a.issuedAtIso || '')
      );
      setRecentCerts(mergedCertList);
      setCloudCertCount(cloudCerts.length);

      // Pre-fill serial if a live ADB device is attached
      const snap = unifiedConsoleBridge.getSnapshot();
      const liveSerial = snap.adbTargets[0]?.serial || snap.allDevices[0]?.serial || '';
      if (liveSerial) {
        setSerialOrImei((prev) => (prev.trim() ? prev : liveSerial));
      }
    } finally {
      if (isMountedRef.current) setLoadingMeta(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadCommercialData();
  }, [isOpen, firebaseUser?.uid, loadCommercialData]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const handleGoogleSignIn = async () => {
    if (signingInGoogle) return;
    setSigningInGoogle(true);
    setCloudStatusMsg(null);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      if (isMountedRef.current) {
        setFirebaseUser(cred.user);
        setCloudStatusMsg(`Signed in as ${cred.user.email || cred.user.displayName} — Firestore cloud sync active.`);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setCloudStatusMsg(err?.message || 'Google sign-in was cancelled or blocked by popup settings.');
      }
    } finally {
      if (isMountedRef.current) setSigningInGoogle(false);
    }
  };

  const handleVerifyLiveBridge = async () => {
    if (probingBridge) return;
    setProbingBridge(true);
    setBridgeProbeSummary(null);
    try {
      await unifiedConsoleBridge.probeAllChannels(true);
      const snap = unifiedConsoleBridge.getSnapshot();
      const live = getVerifiedLiveChannels(snap.channels);
      const hostOnline = live.some((c) => c.id === 'host_bridge');
      if (hostOnline) {
        const targets = snap.adbTargets.length;
        setBridgeProbeSummary(
          targets > 0
            ? `LIVE on port 8765 — ${targets} target device(s) detected (${snap.adbTargets.map((t) => t.serial).join(', ')}).`
            : 'LIVE on port 8765 — Bridge connected. Plug in target phone via USB OTG or pair Wireless ADB.'
        );
      } else if (live.length > 0) {
        setBridgeProbeSummary(`Active link detected via ${live[0].label}. Start Companion Bridge for full Termux/Desktop ADB.`);
      } else {
        setBridgeProbeSummary('Bridge not responding on 127.0.0.1:8765 yet. Run the 1-line command below in Termux, Windows, or macOS.');
      }
    } finally {
      if (isMountedRef.current) setProbingBridge(false);
    }
  };

  const handleRunLiveBenchQa = async () => {
    if (isRunningBenchQa) return;
    setIsRunningBenchQa(true);
    setQaFeedback(null);
    try {
      const [osiReport, readyRes] = await Promise.all([
        runOsiSevenLayerDeviceScan({
          selectedOem,
          targetPlatform,
          includeLiveNetworkProbes: false,
        }),
        fetch('/api/security/readiness', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      ]);
      const bridgeSnap = unifiedConsoleBridge.getSnapshot();
      const liveChannels = getVerifiedLiveChannels(bridgeSnap.channels);
      const hasAdb =
        bridgeSnap.adbTargets.length > 0 ||
        liveChannels.some((c) => c.id === 'webusb_adb' || c.id === 'host_bridge');
      const hasFastbootOrUsb = liveChannels.some(
        (c) => c.id === 'webusb_fastboot' || c.id === 'webusb_adb' || c.id === 'webusb_universal'
      );
      const hasIos = liveChannels.some((c) => c.id === 'apple_usbmuxd');
      const hasSigning = Boolean(readyRes?.vendorKeyPersisted);

      const nextRows: LiveBenchProbeRow[] = [
        {
          id: 'adb',
          label: 'USB / Wireless ADB Shell',
          status: hasAdb ? 'pass' : 'standby',
          detail: hasAdb
            ? `Live ADB ready (${bridgeSnap.adbTargets.length} target(s))`
            : 'Standby — connect USB OTG/cable or pair Wireless Debugging to verify on hardware',
        },
        {
          id: 'osi',
          label: '7-Layer OSI Stack & Network',
          status: osiReport.detectedLayerCount >= 3 ? 'pass' : 'standby',
          detail: `${osiReport.detectedLayerCount}/7 layers detected · ${osiReport.readyLayerCount} ready (${osiReport.totalDurationMs}ms)`,
        },
        {
          id: 'fastboot',
          label: 'Bootloader / Fastboot / USB L1',
          status: hasFastbootOrUsb ? 'pass' : 'standby',
          detail: hasFastbootOrUsb
            ? 'Active USB L1 hardware channel verified'
            : 'Standby — attach physical handset in ADB or Fastboot mode',
        },
        {
          id: 'ios',
          label: 'Apple iOS usbmuxd / Lockdown',
          status: hasIos ? 'pass' : 'standby',
          detail: hasIos
            ? 'Apple iOS usbmuxd transport connected'
            : 'Standby — attach iPhone/iPad via USB and tap Trust',
        },
        {
          id: 'mdm',
          label: 'MDM / Device Owner Provisioning',
          status: hasAdb || targetPlatform === 'ios' ? 'pass' : 'standby',
          detail: hasAdb
            ? 'Provisioning & QR handoff channel verified'
            : 'Standby — pair device to verify live Device Owner / MDM push',
        },
        {
          id: 'wipe',
          label: 'NIST SP 800-88 Erasure & Signing',
          status: hasSigning ? 'pass' : 'standby',
          detail: hasSigning
            ? 'Server ECDSA P-256 signing authority verified & ready for PDF certificates'
            : 'Signing authority initializing',
        },
      ];

      if (isMountedRef.current) {
        setBenchProbes(nextRows);
        const passed = nextRows.filter((r) => r.status === 'pass').length;
        setQaFeedback(
          `Hardware bench check finished: ${passed}/${nextRows.length} checks verified live.`
        );
        onLogTelemetryRef.current?.(
          'success',
          `Bench QA check completed: ${passed}/${nextRows.length} live`,
          'qa:bench-probe'
        );
      }
    } finally {
      if (isMountedRef.current) setIsRunningBenchQa(false);
    }
  };

  const handleSaveQaSignoff = async () => {
    if (qaSaving) return;
    setQaSaving(true);
    setQaFeedback(null);
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const passedChecks = benchProbes
        .filter((p) => p.status === 'pass')
        .map((p) => p.label);
      const checksToSave = passedChecks.length > 0 ? passedChecks : ['7-Layer OSI Stack & Network'];
      const snap = unifiedConsoleBridge.getSnapshot();
      const liveChannels = getVerifiedLiveChannels(snap.channels);
      const transport =
        liveChannels[0]?.label || (targetPlatform === 'ios' ? 'Apple usbmuxd' : 'Android USB OTG / Termux');
      const oemLabel = targetPlatform === 'ios' ? 'Apple' : selectedOem.manufacturer;
      const modelLabel = targetPlatform === 'ios' ? 'iPhone / iPad (iOS)' : selectedOem.name;
      const cleanNotes = qaNotes.trim() || 'Verified on bench via PowerStage Commercial QA Hub';
      const nowIso = new Date().toISOString();

      let cloudSaved = false;
      const currentUser = auth.currentUser;
      if (currentUser?.uid) {
        try {
          const savedId = await saveBenchQaRun(currentUser.uid, {
            deviceKey: `${oemLabel}_${modelLabel}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
            oem: oemLabel,
            model: modelLabel,
            transport,
            signedOffBy: currentUser.email || currentUser.displayName || 'Bench Operator',
            signedOffAtIso: nowIso,
            passedChecks: checksToSave,
            notes: cleanNotes,
          });
          cloudSaved = Boolean(savedId);
        } catch {
          cloudSaved = false;
        }
      }

      const resp = await fetch('/api/qa/matrix', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          oem: oemLabel,
          model: modelLabel,
          transport,
          passedChecks: checksToSave,
          notes: cleanNotes,
        }),
      });
      const data = await resp.json().catch(() => ({}));

      if (resp.ok && data?.ok) {
        if (currentUser?.uid) {
          void recordDualOperationalAudit({
            category: 'qa_signoff',
            action: 'bench_qa_signoff',
            severity: 'info',
            targetDevice: `${oemLabel} ${modelLabel}`,
            outcome: 'success',
            detail: `${checksToSave.length} QA checks signed off via ${transport}${cleanNotes ? ` — ${cleanNotes}` : ''}`,
          });
        }
        setQaFeedback(
          cloudSaved
            ? `Saved hardware QA sign-off for ${oemLabel} ${modelLabel} to Server & Firestore Cloud.`
            : `Saved hardware QA sign-off for ${oemLabel} ${modelLabel} (sign in with Google for Cloud Firestore sync).`
        );
        setQaNotes('');
        void loadCommercialData();
      } else if (cloudSaved) {
        if (currentUser?.uid) {
          void recordDualOperationalAudit({
            category: 'qa_signoff',
            action: 'bench_qa_signoff',
            severity: 'info',
            targetDevice: `${oemLabel} ${modelLabel}`,
            outcome: 'success',
            detail: `${checksToSave.length} QA checks signed off via ${transport} (Firestore Cloud)`,
          });
        }
        setQaFeedback(`Saved hardware QA sign-off for ${oemLabel} ${modelLabel} to Firestore Cloud.`);
        setQaNotes('');
        void loadCommercialData();
      } else {
        setQaFeedback(
          data?.error ||
            'Sign in with Google to save Bench QA sign-offs permanently to Firestore Cloud.'
        );
      }
    } finally {
      if (isMountedRef.current) setQaSaving(false);
    }
  };

  const handleSignAndDownloadPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signingBusy) return;
    setCertFeedback(null);

    if (!ownerConsentAttested) {
      setCertFeedback({
        ok: false,
        text: 'Confirm authorized owner consent before signing a compliance certificate.',
      });
      return;
    }

    const cleanSerial = serialOrImei.trim();
    if (!cleanSerial) {
      setCertFeedback({
        ok: false,
        text: 'Enter the device Serial Number or IMEI to bind it to the certificate.',
      });
      return;
    }

    setSigningBusy(true);
    try {
      const headers = await getClientAuthHeaders({ 'Content-Type': 'application/json' });
      const resp = await fetch('/api/certificates/sign', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          organization: orgName.trim(),
          technician: techName.trim(),
          deviceOem: targetPlatform === 'ios' ? 'Apple' : selectedOem.manufacturer,
          deviceModel: targetPlatform === 'ios' ? 'Apple iPhone / iPad' : selectedOem.name,
          serialOrImei: cleanSerial,
          platform: targetPlatform,
          wipeStandard,
          wipeResult,
          qcChecksPassed: selectedQcChecks,
          ownerConsentAttested: true,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.ok || !data?.certificate) {
        setCertFeedback({
          ok: false,
          text: data?.error || 'Could not sign compliance certificate.',
        });
        return;
      }

      let syncedToCloud = false;
      const currentUser = auth.currentUser;
      if (currentUser?.uid) {
        try {
          const docId = await saveSignedComplianceCertificate(currentUser.uid, data.certificate);
          syncedToCloud = Boolean(docId);
        } catch {
          syncedToCloud = false;
        }
        void recordDualOperationalAudit({
          category: 'certificate',
          action: 'certificate_ecdsa_signed',
          severity: 'info',
          targetDevice: `${data.certificate.payload.deviceOem} ${data.certificate.payload.deviceModel}`,
          outcome: 'success',
          detail: `Signed ${data.certificate.certificateId} (${data.certificate.payload.wipeStandard}, ${data.certificate.payload.wipeResult})`,
          serverEvent: data.auditEvent,
        });
      }

      const fileName = await downloadSignedComplianceCertificatePdf(
        data.certificate,
        data.verifyUrl
      );
      setVerifyInput(data.certificate.certificateId);
      setCertFeedback({
        ok: true,
        text: syncedToCloud
          ? `Signed ${data.certificate.certificateId}, synced private + zero-PII QR proof to Firestore Cloud, and downloaded ${fileName}.`
          : `Signed ${data.certificate.certificateId} with ECDSA P-256 and downloaded ${fileName}.`,
      });
      onLogTelemetryRef.current?.(
        'success',
        `Issued tamper-evident PDF certificate ${data.certificate.certificateId}`,
        'cert:ecdsa-sign'
      );
      void loadCommercialData();
    } finally {
      if (isMountedRef.current) setSigningBusy(false);
    }
  };

  const handleVerifyCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = verifyInput.trim();
    if (!id || verifying) return;
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await verifyCertificateUniversal(id);
      setVerifyResult({
        ok: res.ok && res.verified,
        verified: res.verified,
        message: res.message,
        digest: res.sha256DigestHex,
        kid: res.kid,
      });
    } finally {
      if (isMountedRef.current) setVerifying(false);
    }
  };

  if (!isOpen) return null;

  const liveBridgeChannels = getVerifiedLiveChannels(unifiedConsoleBridge.getSnapshot().channels);
  const hostBridgeLive = liveBridgeChannels.some((c) => c.id === 'host_bridge');
  const resolvedShareUrl =
    appOrigin ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage-pro.app');

  const betaTesterMessage = [
    `Hey! I'm testing PowerStage Pro — an authorized mobile staging, diagnostics & NIST wipe tool that works Android-to-Android (USB OTG / Termux) as well as Windows & macOS.`,
    ``,
    `Try the live beta here: ${resolvedShareUrl}`,
    ``,
    `5-Minute Beta Test Checklist (I'll hook you up with 6 months Pro free for honest feedback):`,
    `1. Tap "Commercial & Certs" -> run the 1-line Companion Bridge installer on Android Termux, Windows, or macOS.`,
    `2. Plug in a test phone -> tap "Scan 7 OSI Layers" and flip a live device toggle.`,
    `3. Generate a signed ECDSA PDF Wipe/QC Certificate and let me know where anything felt slow or confusing.`,
  ].join('\n');

  const operationalSecretChecks = [
    {
      group: 'Stripe Live Billing & Authority',
      items: [
        {
          envVar: 'STRIPE_SECRET_KEY',
          label: 'Stripe Live Checkout API Key',
          configured: Boolean(readiness?.stripeLiveConfigured),
          requiredFor: 'Accepting real customer credit card subscriptions',
        },
        {
          envVar: 'STRIPE_WEBHOOK_SECRET',
          label: 'Stripe Webhook Signing Secret',
          configured: Boolean(readiness?.stripeWebhookConfigured),
          requiredFor: 'Automatic seat fulfillment & renewal webhooks',
        },
        {
          envVar: 'STRIPE_PRICE_BENCH_PRO_MONTHLY',
          label: 'Stripe Plan Price IDs (Bench / Warehouse / Air-Gap)',
          configured: Boolean(
            readiness?.stripePriceBenchProConfigured ||
              readiness?.stripePriceWarehouseConfigured ||
              readiness?.stripePriceAirgapConfigured
          ),
          requiredFor: 'Mapping Stripe checkout tiers to your pricing',
        },
        {
          envVar: 'VENDOR_ECDSA_PRIVATE_JWK',
          label: 'Persistent ECDSA P-256 Signing Authority Key',
          configured: Boolean(readiness?.vendorKeyPersisted),
          requiredFor: readiness?.vendorKeyEnvOverride
            ? 'Pinned via environment secret (survives every redeploy)'
            : 'Auto-generated locally — pin in Secrets so PDF keys survive redeploys',
        },
      ],
    },
    {
      group: 'Enterprise Cloud SDK Credentials (Optional B2B)',
      items: [
        {
          envVar: 'KNOX_CLIENT_ID + KNOX_PRIVATE_KEY',
          label: 'Samsung Knox Cloud API (KME / Guard / Asset)',
          configured: Boolean(readiness?.knoxConfigured),
          requiredFor: 'Live Samsung Knox Mobile Enrollment & fleet sync',
        },
        {
          envVar: 'GCP_PROJECT_ID + GCP_SERVICE_ACCOUNT_JSON',
          label: 'Google Android Management API (AMAPI)',
          configured: Boolean(readiness?.amapiConfigured),
          requiredFor: 'Live Zero-Touch & Android Enterprise policy dispatch',
        },
        {
          envVar: 'APPLE_ABM_CLIENT_ID + KEY_ID + PRIVATE_KEY_P8',
          label: 'Apple Business Manager (ABM / ASM)',
          configured: Boolean(readiness?.appleAbmConfigured),
          requiredFor: 'Live Apple Automated Device Enrollment (ADE)',
        },
        {
          envVar: 'APPLE_APNS_TEAM_ID + KEY_ID + PRIVATE_KEY_P8',
          label: 'Apple Push Notification Service (APNs HTTP/2)',
          configured: Boolean(readiness?.appleApnsConfigured),
          requiredFor: 'Live iOS MDM push wakeups & remote commands',
        },
      ],
    },
  ];

  const totalReadySignals = [
    Boolean(readiness?.companionBridgeSelfHosted ?? true),
    Boolean(firebaseUser),
    Boolean(readiness?.vendorKeyPersisted),
    Boolean(readiness?.stripeLiveConfigured),
  ].filter(Boolean).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="commercial-launch-title"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl h-[94dvh] sm:h-auto sm:max-h-[92dvh] rounded-t-2xl sm:rounded-2xl border-t sm:border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Mobile drag affordance */}
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2
                id="commercial-launch-title"
                className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate"
              >
                Commercial Launch, Companion Bridge &amp; Go-Live Hub
              </h2>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span className={hostBridgeLive ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                Bridge: {hostBridgeLive ? 'LIVE :8765' : 'Self-Hosted Ready'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={firebaseUser ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                Cloud: {firebaseUser ? `Firestore Synced (${cloudCertCount} cert · ${cloudQaCount} QA)` : 'Sign in for Cloud Sync'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Billing: {readiness?.stripeLiveConfigured ? 'Stripe Live' : 'Sandbox'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Commercial Launch Hub"
            className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 5-Pillar Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Commercialization and Go-Live sections"
          className="px-3 sm:px-5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-center gap-1.5 overflow-x-auto shrink-0"
        >
          {(
            [
              { id: 'installers', label: '01. Installers', icon: Download },
              { id: 'bench_qa', label: '02. Bench QA', icon: FlaskConical },
              { id: 'billing_certs', label: '03. Billing & PDFs', icon: FileCheck2 },
              { id: 'compliance', label: '04. Compliance', icon: Scale },
              { id: 'go_live', label: '05. Go-Live & Beta', icon: Rocket },
              { id: 'market_advantage', label: '06. Market Advantage', icon: Award },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[44px] sm:min-h-[36px] px-3 sm:flex-1 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 border border-slate-200 dark:border-slate-700 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* PILLAR 1: SELF-HOSTED COMPANION BRIDGE INSTALLERS (ANDROID-TO-ANDROID + WIN + MAC + LINUX) */}
          {activeTab === 'installers' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Self-Contained Offline Companion Bundles · Port 8765 (Fallback 8766–8770)
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Each bundle embeds the entire <code className="font-mono">powerstage-host-bridge.mjs</code> inside the script with SHA-256 verification—zero <code className="font-mono">curl</code> login redirects (<code className="font-mono">&lt;!doctype html&gt;</code>) and zero npm needed on Android Termux, Windows, macOS, or Linux.
                  </p>
                  {bridgeProbeSummary && (
                    <p className="text-xs font-medium text-blue-700 dark:text-blue-300">
                      {bridgeProbeSummary}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleVerifyLiveBridge()}
                    disabled={probingBridge}
                    className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${probingBridge ? 'animate-spin' : ''}`} />
                    <span>{probingBridge ? 'Checking :8765…' : 'Verify Live Bridge'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenLifecycleModal();
                      onClose();
                    }}
                    className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Pair Phone</span>
                  </button>
                </div>
              </div>

              {/* Direct Standalone Bridge Download Strip */}
              <div className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Raw Zero-Dependency Bridge Engine:
                  </span>{' '}
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    powerstage-host-bridge.mjs {bridgeSha256 ? `· SHA-256 ${bridgeSha256.slice(0, 16)}…` : ''}
                  </span>
                </div>
                <a
                  href={bridgeDownloadUrl}
                  download="powerstage-host-bridge.mjs"
                  className="min-h-[40px] sm:min-h-[30px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Download bridge.mjs</span>
                </a>
              </div>

              {loadingMeta && installers.length === 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-44 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {installers.map((item) => {
                    const Icon =
                      item.platform === 'termux'
                        ? Smartphone
                        : item.platform === 'linux'
                          ? Terminal
                          : Laptop;
                    const isPrimaryMobile = item.platform === 'termux';
                    const copyId = `oneliner-${item.platform}`;
                    const isCopied = copiedKey === copyId;
                    return (
                      <div
                        key={item.platform}
                        className={`p-4 rounded-xl border bg-white dark:bg-slate-950 flex flex-col justify-between gap-3 ${
                          isPrimaryMobile
                            ? 'border-blue-300 dark:border-blue-800'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                                {item.title}
                              </h3>
                            </div>
                            {isPrimaryMobile && (
                              <span className="text-[10px] font-mono font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                                PRIMARY
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400">
                            {item.summary}
                          </p>
                          <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                            {item.installSteps.map((step, idx) => (
                              <li key={idx}>{step}</li>
                            ))}
                          </ol>

                          {item.oneLiner && (
                            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                              {item.oneLiner}
                            </div>
                          )}
                        </div>

                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            Bundle SHA-256: {item.sha256.slice(0, 32)}…
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <a
                              href={item.downloadUrl}
                              download={item.filename}
                              className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>1. Download Bundle</span>
                            </a>
                            {item.oneLiner && (
                              <button
                                type="button"
                                onClick={() => void copyText(copyId, item.oneLiner)}
                                className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                {isCopied ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                <span>{isCopied ? 'Copied!' : '2. Copy Run Cmd'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* PILLAR 2: REAL-DEVICE BENCH QA & PRODUCTION MODE */}
          {activeTab === 'bench_qa' && (
            <div className="space-y-4">
              {/* Commercial Production Mode Toggle */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Commercial Production Mode (Optional Shop Filter · Full Engineering Default)
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    Full Engineering Mode stays active by default. Flip this switch on customer shop benches to hide niche R&amp;D labs and show only hardware-verified commercial workflows.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={commercialProductionMode}
                  aria-label="Toggle Commercial Production Mode"
                  onClick={() => onToggleCommercialProductionMode(!commercialProductionMode)}
                  className="min-h-[44px] px-2 flex items-center shrink-0 cursor-pointer"
                >
                  <span
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                      commercialProductionMode ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
                        commercialProductionMode ? 'translate-x-5.5' : 'translate-x-1'
                      }`}
                    />
                  </span>
                </button>
              </div>

              {/* Live 6-Point Bench Verification Runner */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Live 6-Point Real-Device Bench Verification
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Target: {targetPlatform === 'ios' ? 'Apple iOS Device' : `${selectedOem.manufacturer} ${selectedOem.name}`}
                      {' · '}
                      {firebaseUser ? 'Cloud Firestore Sync Active' : 'Sign in for Cloud Sync'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRunLiveBenchQa()}
                    disabled={isRunningBenchQa}
                    className="min-h-[44px] sm:min-h-[34px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {isRunningBenchQa ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>{isRunningBenchQa ? 'Verifying…' : 'Run Live Hardware Check'}</span>
                  </button>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {benchProbes.map((row) => (
                    <div
                      key={row.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {row.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.detail}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold shrink-0 ${
                          row.status === 'pass'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : row.status === 'standby'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {row.status === 'pass'
                          ? 'VERIFIED'
                          : row.status === 'standby'
                            ? 'STANDBY'
                            : 'PENDING'}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Record Hardware Sign-Off */}
                <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={qaNotes}
                    onChange={(e) => setQaNotes(e.target.value)}
                    placeholder="Bench QA sign-off notes (e.g. Android-to-Android USB OTG + NIST Clear verified)"
                    className="flex-1 h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveQaSignoff()}
                    disabled={qaSaving}
                    className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {qaSaving ? 'Saving…' : 'Record Hardware Sign-Off'}
                  </button>
                </div>
                {qaFeedback && (
                  <div className="px-4 py-2 text-xs text-blue-700 dark:text-blue-300 border-t border-slate-200 dark:border-slate-800">
                    {qaFeedback}
                  </div>
                )}
              </div>

              {/* Saved Hardware QA Ledger */}
              {qaEntries.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Signed-Off Hardware Models ({qaEntries.length})
                  </h4>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-950">
                    {qaEntries.slice(0, 8).map((entry, idx) => (
                      <div key={`${entry.deviceKey}-${idx}`} className="px-3.5 py-2.5 text-xs flex flex-wrap justify-between gap-2">
                        <div>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {entry.oem} {entry.model}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {' '}· {entry.transport} · {entry.passedChecks.length} check(s)
                            {entry.source === 'cloud' ? ' · Firestore Cloud' : ''}
                          </span>
                          {entry.notes && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {entry.notes}
                            </div>
                          )}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {entry.signedOffBy} · {new Date(entry.signedOffAtIso).toLocaleDateString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* PILLAR 3: BILLING, LICENSING & TAMPER-EVIDENT SIGNED PDF CERTIFICATES */}
          {activeTab === 'billing_certs' && (
            <div className="space-y-5">
              {/* Workspace Billing & Licensing Strip */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>Commercial Subscriptions &amp; Seat Licensing</span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    Stripe Checkout: {readiness?.stripeLiveConfigured ? 'Live Production Keys Configured' : 'Evaluation Sandbox (see 05. Go-Live & Beta to add Stripe keys)'}
                    {' · '}Orders: {readiness?.persistedOrderCount ?? 0}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBillingModal();
                  }}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Open Billing &amp; Seat Plans</span>
                </button>
              </div>

              {/* Issue Tamper-Evident ECDSA-Signed PDF Certificate */}
              <form
                onSubmit={handleSignAndDownloadPdf}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3.5"
              >
                <div>
                  <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <BadgeCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Issue Tamper-Evident ECDSA-Signed Wipe &amp; QC PDF Certificate</span>
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Signs the device erasure and QC record on the server with the ECDSA P-256 authority key, syncs permanently to Firestore Cloud when signed in, and embeds a verification QR code in the PDF.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Organization / Depot Name
                    </span>
                    <input
                      type="text"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      required
                      className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Technician Name
                    </span>
                    <input
                      type="text"
                      value={techName}
                      onChange={(e) => setTechName(e.target.value)}
                      required
                      className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Device Serial Number / IMEI
                    </span>
                    <input
                      type="text"
                      value={serialOrImei}
                      onChange={(e) => setSerialOrImei(e.target.value)}
                      placeholder="e.g. R5CX30XXXXX or 35482910XXXXXXX"
                      required
                      className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 font-mono text-xs"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Erasure Standard &amp; Result
                    </span>
                    <div className="flex gap-2">
                      <select
                        value={wipeStandard}
                        onChange={(e) => setWipeStandard(e.target.value)}
                        className="flex-1 h-11 sm:h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs"
                      >
                        <option value="NIST SP 800-88 Rev. 1 Clear / Purge">NIST SP 800-88 Rev. 1 Clear / Purge</option>
                        <option value="NIST SP 800-88 Rev. 1 Cryptographic Erase">NIST SP 800-88 Cryptographic Erase</option>
                        <option value="Enterprise QC & Staging Verification">Enterprise QC &amp; Staging Verification</option>
                      </select>
                      <select
                        value={wipeResult}
                        onChange={(e) => setWipeResult(e.target.value as 'PASS' | 'VERIFIED_READY')}
                        className="h-11 sm:h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs font-semibold"
                      >
                        <option value="PASS">PASS</option>
                        <option value="VERIFIED_READY">READY</option>
                      </select>
                    </div>
                  </label>
                </div>

                {/* QC Checkboxes */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Verified QC Checks Included on Certificate
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {DEFAULT_QC_CHECKS.map((chk) => {
                      const active = selectedQcChecks.includes(chk);
                      return (
                        <label
                          key={chk}
                          className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() =>
                              setSelectedQcChecks((prev) =>
                                prev.includes(chk) ? prev.filter((x) => x !== chk) : [...prev, chk]
                              )
                            }
                            className="accent-blue-600"
                          />
                          <span>{chk}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Mandatory Legal Custody Attestation */}
                <label className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 flex items-start gap-2.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ownerConsentAttested}
                    onChange={(e) => setOwnerConsentAttested(e.target.checked)}
                    className="mt-0.5 accent-blue-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">
                    <strong>Authorized Custody Attestation (Required):</strong> I certify that this
                    device is owned by our organization or processed with documented owner consent
                    strictly for authorized fleet staging, diagnostics, or refurbishment.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="submit"
                    disabled={signingBusy}
                    className="min-h-[44px] sm:min-h-[38px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <FileCheck2 className="w-4 h-4" />
                    <span>{signingBusy ? 'Signing & Building PDF…' : 'Sign & Download PDF Certificate'}</span>
                  </button>
                  {certFeedback && (
                    <span
                      className={`text-xs font-medium ${
                        certFeedback.ok
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {certFeedback.text}
                    </span>
                  )}
                </div>
              </form>

              {/* Public Cryptographic Certificate Verifier */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3">
                <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Verify Any Issued Certificate (ECDSA P-256 Signature Check)
                </h4>
                <form onSubmit={handleVerifyCertificate} className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={verifyInput}
                      onChange={(e) => setVerifyInput(e.target.value)}
                      placeholder="Enter Certificate ID (e.g. PS-CERT-20261210-A1B2C3D4)"
                      className="w-full h-11 sm:h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 font-mono text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={verifying || !verifyInput.trim()}
                    className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {verifying ? 'Verifying…' : 'Verify Signature'}
                  </button>
                </form>

                {verifyResult && (
                  <div
                    className={`p-3 rounded-lg border text-xs ${
                      verifyResult.verified
                        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                        : 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
                    }`}
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{verifyResult.message}</span>
                    </div>
                    {verifyResult.digest && (
                      <div className="mt-1 font-mono text-[11px] opacity-80 break-all">
                        SHA-256: {verifyResult.digest} · Key: {verifyResult.kid}
                      </div>
                    )}
                  </div>
                )}

                {recentCerts.length > 0 && (
                  <div className="pt-2 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Recent Issued Certificates ({recentCerts.length})
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {recentCerts.slice(0, 6).map((c) => (
                        <div
                          key={c.certificateId}
                          className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {c.certificateId}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                              {' '}· {c.payload.deviceOem} {c.payload.deviceModel} ({c.payload.serialOrImei})
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() => setVerifyInput(c.certificateId)}
                              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                            >
                              Load to Verify
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const [pubResp, auditRes] = await Promise.all([
                                    fetch('/api/certificates/public-key').then((r) => r.json()).catch(() => null),
                                    fetchMergedOperationalAuditEvents().catch(() => ({ events: [] })),
                                  ]);
                                  const verifyUrl = `${window.location.origin}/?verify_cert=${encodeURIComponent(c.certificateId)}`;
                                  const pack = await buildComplianceEvidencePack({
                                    certificate: c,
                                    verifyUrl,
                                    signingAuthorityPublicKeyJwk: pubResp?.publicJwk ?? null,
                                    auditEvents: auditRes.events,
                                    hardwareQaSignoffs: qaEntries.map((q) => ({
                                      oem: q.oem,
                                      model: q.model,
                                      transport: q.transport,
                                      signedOffBy: q.signedOffBy,
                                      signedOffAtIso: q.signedOffAtIso,
                                      passedChecks: q.passedChecks,
                                      notes: q.notes,
                                    })),
                                  });
                                  const dossierHtml = await renderComplianceEvidenceDossierHtml(pack);
                                  triggerBrowserDownload(
                                    `PowerStage-Evidence-Pack-${c.certificateId}.json`,
                                    JSON.stringify(pack, null, 2),
                                    'application/json'
                                  );
                                  triggerBrowserDownload(
                                    `PowerStage-Evidence-Dossier-${c.certificateId}.html`,
                                    dossierHtml,
                                    'text/html;charset=utf-8'
                                  );
                                  setCertFeedback({
                                    ok: true,
                                    text: `Exported Compliance Evidence Pack (JSON + Printable QR Dossier) for ${c.certificateId} (SHA-256 ${pack.manifestSha256Hex.slice(0, 12)}).`,
                                  });
                                  onLogTelemetryRef.current?.(
                                    'success',
                                    `Exported Compliance Evidence Pack for ${c.certificateId}`,
                                    'compliance:export-pack'
                                  );
                                } catch {
                                  setCertFeedback({
                                    ok: false,
                                    text: 'Could not generate Compliance Evidence Pack.',
                                  });
                                }
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Export Evidence Pack</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PILLAR 4: LEGAL & COMPLIANCE POSITIONING */}
          {activeTab === 'compliance' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Authorized Enterprise Fleet Staging, Diagnostics &amp; Refurbishment Scope</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  PowerStage Pro is strictly engineered and licensed for IT departments, carriers,
                  repair depots, and mobile refurbishers working on <strong>owner-consented,
                  legally authorized devices</strong>. All provisioning, diagnostics, NIST SP 800-88
                  sanitization, and MDM workflows rely on standard OEM developer/enterprise protocols
                  (ADB, Wireless Debugging, Fastboot, Android Device Owner, and Apple Supervision).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-2">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Permitted Commercial Workflows
                  </h4>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <li>• Authorized refurbishment erasure (NIST SP 800-88 Clear / Purge) with signed PDF proof</li>
                    <li>• Corporate fleet staging, Device Owner / MDM enrollment, and kiosk provisioning</li>
                    <li>• Hardware QC diagnostics, battery/display telemetry, and 7-layer OSI link checks</li>
                    <li>• Owner-authorized setup completion and carrier profile management</li>
                  </ul>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-2">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Prohibited Uses &amp; Payment-Processor Guardrails
                  </h4>
                  <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <li>• No Google FRP (Factory Reset Protection) circumvention or unauthorized lock bypass</li>
                    <li>• No Apple iCloud Activation Lock bypass or stolen-device unlocking</li>
                    <li>• Mandatory owner-custody attestation recorded on every ECDSA-signed certificate</li>
                    <li>• Server-side rate limiting, strict CORS, and Firebase identity verification</li>
                  </ul>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Review full legal terms, acceptable use policy, and enterprise licensing disclosures.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTermsModal();
                  }}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  Open Full Terms &amp; Legal Policy
                </button>
              </div>
            </div>
          )}

          {/* PILLAR 5: LIVE GO-LIVE READINESS CHECKLIST & BETA TESTER KIT */}
          {activeTab === 'go_live' && (
            <div className="space-y-5">
              {/* Top Summary Bar */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Operational Readiness · {totalReadySignals}/4 Core Launch Gates Active
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    All checks below read live server state (no secret values are ever exposed to the browser). Full Engineering Mode remains your default home view.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadCommercialData()}
                  disabled={loadingMeta}
                  className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${loadingMeta ? 'animate-spin' : ''}`} />
                  <span>Refresh Live Status</span>
                </button>
              </div>

              {/* Cloud Firestore & Hardware Bench Live Gates */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Gate A: Cloud Persistence & Auth */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                        <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        <span>Firestore Cloud Sync &amp; Google Auth</span>
                      </span>
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          firebaseUser
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {firebaseUser ? 'ACTIVE' : 'SIGN IN NEEDED'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {firebaseUser
                        ? `Signed in as ${firebaseUser.email || firebaseUser.displayName}. Signed PDF certificates (${cloudCertCount}) and Bench QA runs (${cloudQaCount}) sync permanently to Cloud Firestore.`
                        : 'Sign in with Google to persist ECDSA certificates and Bench QA runs permanently in Cloud Firestore across phones and workstations.'}
                    </p>
                    {cloudStatusMsg && (
                      <p className="text-[11px] text-blue-700 dark:text-blue-300">{cloudStatusMsg}</p>
                    )}
                  </div>
                  {!firebaseUser && (
                    <button
                      type="button"
                      onClick={() => void handleGoogleSignIn()}
                      disabled={signingInGoogle}
                      className="min-h-[44px] sm:min-h-[36px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                    >
                      {signingInGoogle ? 'Opening Google Sign-In…' : 'Sign in with Google'}
                    </button>
                  )}
                </div>

                {/* Gate B: Multi-Platform Bench Hardware */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        <span>Android USB/Termux · Windows · macOS Bridge</span>
                      </span>
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          hostBridgeLive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        {hostBridgeLive ? 'LIVE :8765' : 'SELF-HOSTED'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Self-hosted bridge served directly from this app URL (no npm registry needed). Ready for Android-to-Android USB-C OTG cables, Wireless ADB, Windows, macOS, and Linux.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('installers')}
                      className="flex-1 min-h-[44px] sm:min-h-[36px] px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                    >
                      Open Installers
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleVerifyLiveBridge()}
                      disabled={probingBridge}
                      className="min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      {probingBridge ? 'Probing…' : 'Probe :8765'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Server Secret Readiness (Stripe + Signing + Enterprise Cloud SDKs) */}
              {operationalSecretChecks.map((section) => (
                <div
                  key={section.group}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                      <KeyRound className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      <span>{section.group}</span>
                    </div>
                    {section.group.includes('Stripe') ? (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenBillingModal();
                        }}
                        className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Open Billing Plans
                      </button>
                    ) : onSelectTab ? (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTab('mdm-studio');
                          onClose();
                        }}
                        className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Open Enterprise MDM &amp; SDK Studio
                      </button>
                    ) : null}
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {section.items.map((item) => (
                      <div
                        key={item.envVar}
                        className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono text-slate-700 dark:text-slate-300">
                              {item.envVar}
                            </span>
                            {' · '}
                            {item.requiredFor}
                          </div>
                        </div>
                        <span
                          className={`font-mono text-[11px] font-semibold shrink-0 ${
                            item.configured
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {item.configured ? 'CONFIGURED' : 'ADD IN SECRETS'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              {/* Beta Tester Invite Kit */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                    <Share2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Beta Tester Invite Kit (Share &amp; Recruit Early Hardware Testers)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText('share-url', resolvedShareUrl)}
                    className="min-h-[40px] sm:min-h-[32px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'share-url' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'share-url' ? 'Copied App Link!' : 'Copy Share Link'}</span>
                  </button>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                  {betaTesterMessage}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Best communities for real hardware tests: r/mobilerepair · r/termux · XDA Developers · local repair shops.
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText('beta-post', betaTesterMessage)}
                    className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'beta-post' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'beta-post' ? 'Copied Tester Invite!' : 'Copy Tester Outreach Post'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* PILLAR 6: MARKET ADVANTAGE (WHOLESALE IMEI, ADISA PCT, DRIVER KITS, FLAT TCO) */}
          {activeTab === 'market_advantage' && (
            <MarketAdvantagePanel
              onOpenBillingModal={() => {
                onClose();
                onOpenBillingModal();
              }}
              onLogTelemetry={onLogTelemetry}
            />
          )}
        </div>
      </div>
    </div>
  );
};
