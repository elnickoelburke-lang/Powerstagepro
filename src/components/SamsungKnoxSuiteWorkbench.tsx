/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  Cpu,
  Download,
  KeyRound,
  Lock,
  Network,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Usb,
  Zap,
} from 'lucide-react';
import type { OEMProfile } from '../types';
import { executeLiveAdbShell, isAnyHardwareConnected } from '../utils/hardwareAdbBridge';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import { downloadBlob } from '../utils/stagingRecipeExporter';

export type KnoxSuiteSubTab =
  | 'probe'
  | 'knox_guard'
  | 'knox_matrix'
  | 'knox_cloud'
  | 'vault_sdk';

interface SamsungKnoxSuiteWorkbenchProps {
  selectedProfile: OEMProfile;
  initialSubTab?: KnoxSuiteSubTab;
  onNavigateTab?: (tab: string) => void;
  onOpenOdin?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

interface LiveKnoxHardwareSnapshot {
  probedAtIso: string;
  transport: string;
  manufacturer: string;
  model: string;
  serial: string;
  bootloader: string;
  oneUiVersion: string;
  androidVersion: string;
  sdkLevel: string;
  cscSalesCode: string;
  warrantyBit: '0x0' | '0x1' | 'Unknown';
  kgState: string;
  emDid: string;
  flashLocked: string;
  verifiedBootState: string;
  vbmetaState: string;
  keystoreType: string;
  strongBoxPresent: boolean;
  knoxPackages: string[];
  deviceOwners: string;
  knoxProvisionCompleted: string;
  secSetupCompleted: string;
  receiptSha256: string;
}

interface KnoxMatrixNode {
  id: string;
  name: string;
  category: 'Galaxy Phone' | 'Galaxy Tab' | 'Galaxy Watch' | 'Samsung TV' | 'Bespoke Appliance';
  serialOrId: string;
  warrantyBit: '0x0' | '0x1' | 'N/A';
  trustChainState: 'Trusted' | 'Pending Verify' | 'Isolated';
  credentialSync: boolean;
  e2eeBackup: boolean;
  lastCheckedIso: string;
  notes: string;
}

const KNOX_CLOUD_REGIONS = [
  { id: 'global', label: 'Global KCS (kcs.samsungknox.com)', origin: 'https://kcs.samsungknox.com' },
  { id: 'us', label: 'US KCS (us-kcs-api.samsungknox.com)', origin: 'https://us-kcs-api.samsungknox.com' },
  { id: 'eu', label: 'EU KCS (eu-kcs-api.samsungknox.com)', origin: 'https://eu-kcs-api.samsungknox.com' },
  { id: 'ap', label: 'APAC KCS (ap-kcs-api.samsungknox.com)', origin: 'https://ap-kcs-api.samsungknox.com' },
];

const KG_LIFECYCLE_STATES = [
  {
    state: 'CHECKING',
    meaning: 'Initial carrier/Knox Guard bootstrap check on first boot after factory reset.',
    behavior: 'Transitional state; switches automatically once Samsung KG servers respond.',
  },
  {
    state: 'PRENORMAL',
    meaning: '7-day (168h) RMM / KG evaluation window before server confirmation completes.',
    behavior: 'OEM Unlock toggle is hidden in Developer Options; Download Mode blocks custom binaries.',
  },
  {
    state: 'ACTIVE',
    meaning: 'Enrolled in Knox Guard (carrier finance / enterprise asset protection), currently paid up.',
    behavior: 'Device operates normally; KG client checks periodic cloud heartbeat.',
  },
  {
    state: 'LOCKED',
    meaning: 'Payment overdue, lost mode, or enterprise lease lock asserted by KG tenant.',
    behavior: 'Screen displays KG lock overlay; requires KG Cloud Unlock/Complete or Offline PIN.',
  },
  {
    state: 'COMPLETED',
    meaning: 'Lease satisfied or enterprise offboarding completed cleanly in Knox Guard portal.',
    behavior: 'Clean resale posture; safe for ITAD grading, CSC switch, and carrier handoff.',
  },
];

const KNOX_ECOSYSTEM_PLATFORMS = [
  {
    id: 'knox_vault',
    name: 'Knox Vault & StrongBox EAL6+',
    layer: 'Hardware Silicon + Secure Processor',
    summary:
      'Isolated dedicated secure processor with tamper-resistant memory storing PINs, biometrics, Samsung Attestation Keys (SAK), and Passkeys outside the main SoC.',
    adbCommand:
      'echo "KEYSTORE=$(getprop ro.hardware.keystore) TYPE=$(getprop ro.security.keystore.keytype)" ; pm list features | grep -E "strongbox|keystore"',
  },
  {
    id: 'knox_dualdar',
    name: 'DualDAR (Dual Data-at-Rest)',
    layer: 'FIPS 140-3 + NIAP Common Criteria',
    summary:
      'Applies two independent encryption layers (hardware AES-XTS + secondary FIPS software crypto) for regulated defense, healthcare, and government Work Profiles.',
    adbCommand:
      'echo "CRYPTO_STATE=$(getprop ro.crypto.state) TYPE=$(getprop ro.crypto.type)" ; dumpsys knox_dualdar 2>/dev/null | head -n 25',
  },
  {
    id: 'knox_rkp_defex',
    name: 'Real-time Kernel Protection (RKP) & DEFEX',
    layer: 'Hypervisor / EL2 Kernel Guard',
    summary:
      'Hardware-assisted EL2 hypervisor prevents unauthorized kernel code injection, privilege escalation, and page table tampering at runtime.',
    adbCommand:
      'echo "VERIFIED_BOOT=$(getprop ro.boot.verifiedbootstate) VBMETA=$(getprop ro.boot.vbmeta.device_state) WARRANTY=$(getprop ro.boot.warranty_bit)"',
  },
  {
    id: 'knox_prokiosk',
    name: 'Knox Customization & ProKiosk SDK',
    layer: 'POS · Warehouse · Embedded One UI',
    summary:
      'Locks Galaxy devices into dedicated single-app kiosks, suppresses Setup Wizard, remaps XCover/Side keys, and auto-launches Samsung DeX on USB-C dock.',
    adbCommand:
      'echo "SEC_OOBE=$(settings get global sec_setupwizard_complete) KNOX_PROV=$(settings get global knox_provisioning_completed)" ; dumpsys activity top | head -n 20',
  },
  {
    id: 'knox_sak',
    name: 'Samsung Attestation Key (SAK) & KPE',
    layer: 'Cryptographic Hardware Identity',
    summary:
      'Factory-provisioned asymmetric certificate chain proving the device is genuine Samsung hardware with an untripped 0x0 Knox Warranty Bit.',
    adbCommand:
      'pm list packages | grep -E "attestation|klmsagent|kpecore" ; getprop ro.boot.em.did',
  },
  {
    id: 'knox_capture_dex',
    name: 'Knox Capture & Knox Platform DeX',
    layer: 'Barcode Wedge & Desktop Bridge',
    summary:
      'Turns Galaxy camera into enterprise barcode keyboard wedge (without code changes) and governs USB-C / wireless DeX policies across field tablets.',
    adbCommand:
      'pm list packages | grep -E "dex|desktopmode|knox.capture|knox.container" ; getprop sys.desktop.mode',
  },
];

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function wrapPem(base64: string, label: string): string {
  const chunks = base64.match(/.{1,64}/g) || [base64];
  return `-----BEGIN ${label}-----\n${chunks.join('\n')}\n-----END ${label}-----`;
}

export const SamsungKnoxSuiteWorkbench: React.FC<SamsungKnoxSuiteWorkbenchProps> = ({
  selectedProfile,
  initialSubTab = 'probe',
  onNavigateTab,
  onOpenOdin,
  onLogTelemetry,
}) => {
  const [subTab, setSubTab] = useState<KnoxSuiteSubTab>(initialSubTab);

  // Live USB Hardware Probe State
  const [isProbing, setIsProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [hwSnap, setHwSnap] = useState<LiveKnoxHardwareSnapshot | null>(null);
  const [adbOutput, setAdbOutput] = useState<string | null>(null);
  const [isRunningAction, setIsRunningAction] = useState(false);

  // Knox Guard Controls
  const [kgTargetImei, setKgTargetImei] = useState('');
  const [kgTargetSerial, setKgTargetSerial] = useState('');
  const [kgBlinkMessage, setKgBlinkMessage] = useState(
    'Authorized depot verification: contact fleet operations to complete lease clearance.'
  );
  const [kgLockMessage, setKgLockMessage] = useState(
    'Device locked by Enterprise Knox Guard Admin.'
  );
  const [kgPhoneContact, setKgPhoneContact] = useState('+61 1800 555 019');
  const [kgApiResult, setKgApiResult] = useState<string | null>(null);
  const [kgBusy, setKgBusy] = useState(false);

  // Knox Matrix Trust Chain State (explicit operator-registered + hardware-probed nodes)
  const [matrixNodes, setMatrixNodes] = useState<KnoxMatrixNode[]>([]);
  const [newNodeName, setNewNodeName] = useState('Galaxy S25 Ultra');
  const [newNodeCategory, setNewNodeCategory] = useState<KnoxMatrixNode['category']>('Galaxy Phone');
  const [newNodeSerial, setNewNodeSerial] = useState('');
  const [matrixAuditOutput, setMatrixAuditOutput] = useState<string | null>(null);
  const [matrixBusy, setMatrixBusy] = useState(false);

  // Knox Cloud Portal & Auth Credentials (Memory Only — never persisted to localStorage)
  const [cloudRegionOrigin, setCloudRegionOrigin] = useState<string>('https://kcs.samsungknox.com');
  const [knoxClientId, setKnoxClientId] = useState<string>('');
  const [knoxPrivateKeyPem, setKnoxPrivateKeyPem] = useState<string>('');
  const [knoxPublicKeyB64, setKnoxPublicKeyB64] = useState<string>('');
  const [knoxAccessToken, setKnoxAccessToken] = useState<string>('');
  const [signedJwtPreview, setSignedJwtPreview] = useState<string>('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudResponse, setCloudResponse] = useState<string | null>(null);

  // KME / E-FOTA / KC Payload Builders
  const [kmeProfileId, setKmeProfileId] = useState('KME_POWERSTAGE_AU_OOBE');
  const [kmeImeiInput, setKmeImeiInput] = useState('');
  const [kmeSerialInput, setKmeSerialInput] = useState('');
  const [kmeTag, setKmeTag] = useState('AU_Staging_Clean');
  const [efotaTargetCsc, setEfotaTargetCsc] = useState('XSA');
  const [efotaTargetBuild, setEfotaTargetBuild] = useState('S928BXXU4AYB7');
  const [kcDeviceAction, setKcDeviceAction] = useState<'prokiosk' | 'dex_auto' | 'xcover_key'>('prokiosk');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const runLiveShell = async (label: string, cmd: string) => {
    setIsRunningAction(true);
    setProbeError(null);
    onLogTelemetry?.('action', `Knox ADB [${label}]`, cmd);
    try {
      const res = await executeLiveAdbShell(cmd);
      if (!res.ok) {
        const msg = res.error || 'Connect a Samsung device via WebUSB ADB or Host Bridge first.';
        setProbeError(msg);
        setAdbOutput(`[HARDWARE REQUIRED] ${msg}\nCommand: ${cmd}`);
        onLogTelemetry?.('warn', `Knox ADB failed: ${msg}`, cmd);
        return null;
      }
      const out = (res.stdout || '').trim() || '(Executed cleanly — empty stdout)';
      setAdbOutput(`[${res.transport}] adb shell ${cmd}\n\n${out}`);
      onLogTelemetry?.('success', `Knox ADB [${label}] executed over ${res.transport}`, cmd);
      return res;
    } catch (err: any) {
      const msg = err?.message || 'USB ADB execution error';
      setProbeError(msg);
      return null;
    } finally {
      setIsRunningAction(false);
    }
  };

  const handleProbeSamsungHardware = async (pairWebUsbFirst = false) => {
    setIsProbing(true);
    setProbeError(null);
    try {
      const hw = await isAnyHardwareConnected();
      if (pairWebUsbFirst && !hw.connected) {
        await sharedWebUsbAdb.connectAndAuthenticate((m) =>
          onLogTelemetry?.('info', `WebUSB Knox Probe: ${m}`)
        );
      }

      const probeCmd = [
        'echo "MFG=$(getprop ro.product.manufacturer)"',
        'echo "MODEL=$(getprop ro.product.model)"',
        'echo "SERIAL=$(getprop ro.serialno)"',
        'echo "BL=$(getprop ro.boot.bootloader)"',
        'echo "ONEUI=$(getprop ro.build.version.oneui)"',
        'echo "ANDROID=$(getprop ro.build.version.release)"',
        'echo "SDK=$(getprop ro.build.version.sdk)"',
        'echo "CSC=$(getprop ro.csc.sales_code)"',
        'echo "WARRANTY=$(getprop ro.boot.warranty_bit)"',
        'echo "WARRANTY2=$(getprop ro.warranty_bit)"',
        'echo "KG=$(getprop ro.boot.kg.state)"',
        'echo "EMDID=$(getprop ro.boot.em.did)"',
        'echo "FLASHLOCKED=$(getprop ro.boot.flash.locked)"',
        'echo "VB=$(getprop ro.boot.verifiedbootstate)"',
        'echo "VBMETA=$(getprop ro.boot.vbmeta.device_state)"',
        'echo "KEYSTORE=$(getprop ro.hardware.keystore)"',
        'echo "KEYTYPE=$(getprop ro.security.keystore.keytype)"',
        'echo "KNOXPROV=$(settings get global knox_provisioning_completed)"',
        'echo "SECOOBE=$(settings get global sec_setupwizard_complete)"',
        'echo "STRONGBOX=$(pm list features | grep -c strongbox)"',
        'echo "OWNERS=$(dpm list-owners | tr "\\n" ";")"',
        'echo "PKGS=$(pm list packages | grep -E "knox|kgclient|klmsagent|svcagent|scpm|authfw" | tr "\\n" ",")"',
      ].join(' ; ');

      const res = await executeLiveAdbShell(probeCmd);
      if (!res.ok) {
        setProbeError(
          res.error ||
            'No live WebUSB ADB or Host Companion Bridge target detected. Pair USB ADB or connect Switchboard first.'
        );
        return;
      }

      const kv: Record<string, string> = {};
      for (const line of (res.stdout || '').split(/\r?\n/)) {
        const idx = line.indexOf('=');
        if (idx > 0) {
          kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
      }

      const warrantyRaw = kv.WARRANTY || kv.WARRANTY2 || '';
      const warrantyBit: LiveKnoxHardwareSnapshot['warrantyBit'] =
        warrantyRaw === '0' || warrantyRaw === '0x0'
          ? '0x0'
          : warrantyRaw === '1' || warrantyRaw === '0x1'
          ? '0x1'
          : 'Unknown';

      const knoxPackages = (kv.PKGS || '')
        .split(',')
        .map((s) => s.replace(/^package:/, '').trim())
        .filter(Boolean);

      const probedAtIso = new Date().toISOString();
      const canonical = JSON.stringify({
        serial: kv.SERIAL || 'UNKNOWN',
        model: kv.MODEL || selectedProfile.name,
        warrantyBit,
        kgState: kv.KG || 'NOT_REPORTED',
        csc: kv.CSC || '',
        probedAtIso,
      });
      const receiptSha256 = await computeSha256Hex(new TextEncoder().encode(canonical));

      const snap: LiveKnoxHardwareSnapshot = {
        probedAtIso,
        transport: res.transport,
        manufacturer: kv.MFG || 'Unknown',
        model: kv.MODEL || 'Unknown',
        serial: kv.SERIAL || 'Unknown',
        bootloader: kv.BL || 'Unknown',
        oneUiVersion: kv.ONEUI || 'N/A',
        androidVersion: kv.ANDROID || 'N/A',
        sdkLevel: kv.SDK || 'N/A',
        cscSalesCode: kv.CSC || 'Unreported',
        warrantyBit,
        kgState: (kv.KG || 'NOT_REPORTED').toUpperCase(),
        emDid: kv.EMDID || 'Unreported',
        flashLocked: kv.FLASHLOCKED === '0' ? 'UNLOCKED (0)' : kv.FLASHLOCKED === '1' ? 'LOCKED (1)' : kv.FLASHLOCKED || 'Unknown',
        verifiedBootState: kv.VB || 'Unknown',
        vbmetaState: kv.VBMETA || 'Unknown',
        keystoreType: [kv.KEYSTORE, kv.KEYTYPE].filter(Boolean).join(' / ') || 'Hardware TEE',
        strongBoxPresent: Number(kv.STRONGBOX || 0) > 0,
        knoxPackages,
        deviceOwners: kv.OWNERS || 'None',
        knoxProvisionCompleted: kv.KNOXPROV || 'null',
        secSetupCompleted: kv.SECOOBE || 'null',
        receiptSha256,
      };

      setHwSnap(snap);
      if (snap.serial && snap.serial !== 'Unknown') {
        setKgTargetSerial((prev) => prev || snap.serial);
        setKmeSerialInput((prev) => prev || snap.serial);
        setNewNodeSerial((prev) => prev || snap.serial);
      }
      if (snap.cscSalesCode && snap.cscSalesCode !== 'Unreported') {
        setEfotaTargetCsc(snap.cscSalesCode);
      }
      onLogTelemetry?.(
        'success',
        `Knox hardware probed on ${snap.model} (${snap.serial}) — Warranty ${snap.warrantyBit}, KG ${snap.kgState}`
      );
    } catch (err: any) {
      setProbeError(err?.message || 'Samsung Knox USB probe failed.');
    } finally {
      setIsProbing(false);
    }
  };

  const handleDownloadAttestationReceipt = () => {
    if (!hwSnap) return;
    downloadBlob(
      JSON.stringify(hwSnap, null, 2),
      `knox-attestation-${hwSnap.serial || 'device'}.json`,
      'application/json'
    );
    onLogTelemetry?.('success', `Exported SHA-256 Knox Attestation Receipt for ${hwSnap.serial}`);
  };

  const handleGenerateRsaKeypair = async () => {
    try {
      const kp = await window.crypto.subtle.generateKey(
        {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-512',
        },
        true,
        ['sign', 'verify']
      );
      const pkcs8 = await window.crypto.subtle.exportKey('pkcs8', kp.privateKey);
      const spki = await window.crypto.subtle.exportKey('spki', kp.publicKey);
      const privPem = wrapPem(arrayBufferToBase64(pkcs8), 'PRIVATE KEY');
      const pubB64 = arrayBufferToBase64(spki);
      setKnoxPrivateKeyPem(privPem);
      setKnoxPublicKeyB64(pubB64);
      setCloudResponse(
        'Generated 2048-bit RSA PKCS#8 + SPKI keypair in browser memory.\nPaste the Public Key (Base64 SPKI) into Samsung Knox Admin Portal -> Download Credentials, or keep Private Key in memory for RS512 JWT signing.'
      );
      onLogTelemetry?.('success', 'Generated RSA-2048 Knox JWT keypair in memory');
    } catch (err: any) {
      setCloudResponse(`Key generation failed: ${err?.message || 'WebCrypto unsupported'}`);
    }
  };

  const handleSignOrExchangeKnoxToken = async (exchangeLive: boolean) => {
    setCloudBusy(true);
    setCloudResponse(null);
    try {
      const res = await fetch('/api/v1/knox/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          regionOrigin: cloudRegionOrigin,
          clientIdentifier: knoxClientId.trim(),
          privateKeyPem: knoxPrivateKeyPem.trim(),
          publicKeyB64: knoxPublicKeyB64.trim() || undefined,
          validityMinutes: 30,
          exchangeLive,
        }),
      });
      const json = await res.json();
      if (json.clientIdentifierJwt) {
        setSignedJwtPreview(json.clientIdentifierJwt);
      }
      if (json.ok && json.data?.accessToken) {
        setKnoxAccessToken(String(json.data.accessToken));
      }
      setCloudResponse(JSON.stringify(json, null, 2));
      onLogTelemetry?.(
        json.ok ? 'success' : 'warn',
        exchangeLive
          ? `Knox Cloud token exchange status ${json.status || res.status}`
          : 'Signed RS512 Knox clientIdentifierJwt assertion'
      );
    } catch (err: any) {
      setCloudResponse(`Network error: ${err?.message || 'Unable to reach /api/v1/knox/token'}`);
    } finally {
      setCloudBusy(false);
    }
  };

  const dispatchKnoxCloudApi = async (
    service: 'kme' | 'kg' | 'kc' | 'efota' | 'kai',
    action:
      | 'list_profiles'
      | 'list_devices'
      | 'upload_devices'
      | 'unassign_devices'
      | 'kg_list'
      | 'kg_blink'
      | 'kg_lock'
      | 'kg_unlock'
      | 'kg_complete'
      | 'kc_profiles'
      | 'efota_campaigns'
      | 'kai_health',
    payload?: Record<string, unknown>,
    targetOutputSetter?: (txt: string | null) => void
  ) => {
    const setOut = targetOutputSetter || setCloudResponse;
    const setBusy = targetOutputSetter ? setKgBusy : setCloudBusy;
    setBusy(true);
    setOut(null);
    try {
      const res = await fetch('/api/v1/knox/dispatch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PowerStage-Client': 'web-ui',
        },
        body: JSON.stringify({
          regionOrigin: cloudRegionOrigin,
          accessToken: knoxAccessToken.trim(),
          clientIdentifier: knoxClientId.trim() || undefined,
          service,
          action,
          payload,
        }),
      });
      const json = await res.json();
      setOut(JSON.stringify(json, null, 2));
      onLogTelemetry?.(
        json.ok ? 'success' : 'warn',
        `Knox Cloud [${service.toUpperCase()} · ${action}] HTTP ${json.status || res.status}`
      );
    } catch (err: any) {
      setOut(`Knox dispatch error: ${err?.message || 'Request failed'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAddMatrixNode = (fromHardware: boolean) => {
    const id = `km_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (fromHardware && hwSnap) {
      const node: KnoxMatrixNode = {
        id,
        name: `${hwSnap.manufacturer} ${hwSnap.model}`.trim(),
        category: hwSnap.model.toLowerCase().includes('tab') ? 'Galaxy Tab' : 'Galaxy Phone',
        serialOrId: hwSnap.serial,
        warrantyBit: hwSnap.warrantyBit === 'Unknown' ? 'N/A' : hwSnap.warrantyBit,
        trustChainState:
          hwSnap.warrantyBit === '0x0' && hwSnap.kgState !== 'LOCKED'
            ? 'Trusted'
            : 'Pending Verify',
        credentialSync: hwSnap.knoxPackages.some((p) => p.includes('authfw') || p.includes('scpm')),
        e2eeBackup: hwSnap.strongBoxPresent,
        lastCheckedIso: hwSnap.probedAtIso,
        notes: `CSC ${hwSnap.cscSalesCode} · KG ${hwSnap.kgState} · StrongBox ${hwSnap.strongBoxPresent ? 'Yes' : 'No'}`,
      };
      setMatrixNodes((prev) => [node, ...prev]);
      onLogTelemetry?.('success', `Added USB hardware node ${node.serialOrId} to Knox Matrix Trust Chain`);
      return;
    }

    const serialClean = newNodeSerial.trim();
    if (!serialClean) {
      setMatrixAuditOutput('Enter a device serial number or Galaxy/SmartThings node ID before adding.');
      return;
    }
    const node: KnoxMatrixNode = {
      id,
      name: newNodeName.trim() || 'Galaxy Device',
      category: newNodeCategory,
      serialOrId: serialClean,
      warrantyBit: newNodeCategory === 'Samsung TV' || newNodeCategory === 'Bespoke Appliance' ? 'N/A' : '0x0',
      trustChainState: 'Pending Verify',
      credentialSync: true,
      e2eeBackup: true,
      lastCheckedIso: new Date().toISOString(),
      notes: 'Operator-registered Trust Chain endpoint awaiting attestation.',
    };
    setMatrixNodes((prev) => [node, ...prev]);
    setNewNodeSerial('');
    onLogTelemetry?.('info', `Registered Knox Matrix Trust Chain node: ${node.name} (${node.serialOrId})`);
  };

  const handleToggleMatrixIsolation = (id: string) => {
    setMatrixNodes((prev) =>
      prev.map((n) =>
        n.id === id
          ? {
              ...n,
              trustChainState: n.trustChainState === 'Isolated' ? 'Trusted' : 'Isolated',
              lastCheckedIso: new Date().toISOString(),
            }
          : n
      )
    );
  };

  const handleProbeKnoxMatrixOnUsb = async () => {
    setMatrixBusy(true);
    setMatrixAuditOutput(null);
    const cmd = [
      'echo "SCPM=$(pm path com.samsung.android.scpm 2>/dev/null | head -n1)"',
      'echo "AUTHFV=$(pm path com.samsung.android.authfw 2>/dev/null | head -n1)"',
      'echo "MCF=$(pm path com.samsung.android.mcfserver 2>/dev/null | head -n1)"',
      'echo "QUICKSHARE=$(pm path com.samsung.android.app.sharelive 2>/dev/null | head -n1)"',
      'echo "STRONGBOX=$(pm list features | grep -c strongbox)"',
      'echo "WARRANTY=$(getprop ro.boot.warranty_bit)"',
      'echo "CONTINUITY=$(settings get system mcf_continuity)"',
    ].join(' ; ');
    try {
      const res = await executeLiveAdbShell(cmd);
      if (!res.ok) {
        setMatrixAuditOutput(`[HARDWARE REQUIRED] ${res.error || 'Connect a Samsung Galaxy device via USB ADB or Host Bridge.'}`);
      } else {
        setMatrixAuditOutput(`[LIVE KNOX MATRIX ON-DEVICE PROBE · ${res.transport}]\n\n${res.stdout}`);
        onLogTelemetry?.('success', 'Probed Knox Matrix Credential Sync & Trust Chain packages over ADB', cmd);
      }
    } finally {
      setMatrixBusy(false);
    }
  };

  const kmePayloadPreview = useMemo(
    () =>
      JSON.stringify(
        {
          devices: [
            {
              imei: kmeImeiInput.trim() || '{IMEI_15_DIGITS}',
              serialNumber: kmeSerialInput.trim() || '{SERIAL_NUMBER}',
              profileId: kmeProfileId.trim() || 'KME_POWERSTAGE_AU_OOBE',
              tags: [kmeTag.trim() || 'AutoStaging'],
            },
          ],
          forceReassign: true,
        },
        null,
        2
      ),
    [kmeImeiInput, kmeSerialInput, kmeProfileId, kmeTag]
  );

  const efotaPolicyJson = useMemo(
    () =>
      JSON.stringify(
        {
          campaignName: `PowerStage_EFOTA_${efotaTargetCsc}_${efotaTargetBuild}`,
          targetModel: selectedProfile.name,
          cscSalesCode: efotaTargetCsc,
          lockedFirmwareBuild: efotaTargetBuild,
          downloadConstraint: 'WIFI_ONLY',
          minimumBatteryPercent: 50,
          forceAutoInstall: true,
          deferredOtaWindowUtc: { startHour: 1, endHour: 4 },
        },
        null,
        2
      ),
    [efotaTargetCsc, efotaTargetBuild, selectedProfile.name]
  );

  const kcPayloadJson = useMemo(() => {
    if (kcDeviceAction === 'dex_auto') {
      return JSON.stringify(
        {
          profileMode: 'KnoxConfigure_Dynamic',
          knoxDeX: {
            autoRunOnHdmiConnect: true,
            disableStandbyScreenTimeout: true,
            statusBarVisible: true,
          },
        },
        null,
        2
      );
    }
    if (kcDeviceAction === 'xcover_key') {
      return JSON.stringify(
        {
          profileMode: 'KnoxConfigure_HardwareKeyRemap',
          hardwareKeyMapping: {
            keyCode: 'KEYCODE_XCOVER_TOP',
            shortPressIntent: 'com.powerstage.staging/.ScanBarcodeActivity',
            longPressIntent: 'com.symbol.datawedge.api.ACTION',
          },
        },
        null,
        2
      );
    }
    return JSON.stringify(
      {
        profileMode: 'KnoxConfigure_ProKiosk_SetupEdition',
        kioskPackage: 'com.powerstage.staging',
        skipSetupWizard: true,
        hideStatusBarNotifications: false,
        disableFactoryResetOption: false,
        stayAwakeWhilePluggedIn: true,
      },
      null,
      2
    );
  }, [kcDeviceAction]);

  const kgCloudPayload = useMemo(
    () => ({
      deviceIds: [
        ...(kgTargetImei.trim() ? [kgTargetImei.trim()] : []),
        ...(kgTargetSerial.trim() ? [kgTargetSerial.trim()] : []),
      ],
      message: kgBlinkMessage,
      phoneNumber: kgPhoneContact,
    }),
    [kgTargetImei, kgTargetSerial, kgBlinkMessage, kgPhoneContact]
  );

  const subTabs: Array<{ id: KnoxSuiteSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'probe', label: 'Hardware & Vault Probe', icon: ShieldCheck },
    { id: 'knox_guard', label: 'Knox Guard (KG)', icon: Lock },
    { id: 'knox_matrix', label: 'Knox Matrix Trust Chain', icon: Network },
    { id: 'knox_cloud', label: 'Knox Cloud (KME · KC · E-FOTA)', icon: Cloud },
    { id: 'vault_sdk', label: 'Vault · DualDAR · ProKiosk', icon: Cpu },
  ];

  return (
    <div className="space-y-6">
      {/* Header Surface */}
      <section className="p-6 rounded-2xl border border-slate-200 bg-white text-slate-900">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Samsung Enterprise &amp; Security</span>
                <span aria-hidden="true">·</span>
                <span>Target Profile: {selectedProfile.name}</span>
                {hwSnap && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-emerald-700 font-semibold">
                      USB {hwSnap.serial} (Warranty {hwSnap.warrantyBit})
                    </span>
                  </>
                )}
              </div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 mt-0.5">
                Samsung Knox Command Suite
              </h1>
              <p className="text-xs text-slate-600 mt-0.5">
                Live Knox Vault &amp; e-Fuse hardware attestation, Knox Guard (KG) lease clearance, Knox Matrix cross-device Trust Chain, and KME / E-FOTA / Knox Configure Cloud APIs.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenOdin && (
              <button
                type="button"
                onClick={onOpenOdin}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Zap className="w-3.5 h-3.5 text-blue-600" />
                <span>Odin / LOKE Flasher</span>
              </button>
            )}
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('csc')}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5 text-indigo-600" />
                <span>CSC Switcher</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleProbeSamsungHardware(true)}
              disabled={isProbing}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>{isProbing ? 'Probing USB…' : 'Probe Samsung USB'}</span>
            </button>
          </div>
        </div>

        {/* Sub-Tab Bar */}
        <div
          role="tablist"
          aria-label="Samsung Knox Suite Sections"
          className="mt-5 pt-4 border-t border-slate-200 flex items-center gap-1.5 overflow-x-auto"
        >
          {subTabs.map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {probeError && (
        <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold">Hardware Connection Notice</div>
            <div>{probeError}</div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: LIVE HARDWARE & KNOX VAULT PROBE                               */}
      {/* ===================================================================== */}
      {subTab === 'probe' && (
        <div className="space-y-6">
          {/* Status Metrics Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl border border-slate-200 bg-white">
              <div className="text-xs font-medium text-slate-500">Knox Warranty Bit (e-Fuse)</div>
              <div className="text-lg font-bold font-mono tabular-nums mt-1 text-slate-900">
                {hwSnap ? hwSnap.warrantyBit : 'Awaiting Probe'}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {hwSnap
                  ? hwSnap.warrantyBit === '0x0'
                    ? 'Intact factory hardware seal'
                    : hwSnap.warrantyBit === '0x1'
                    ? 'Tripped — custom binary or bootloader unlock detected'
                    : 'Property unreported on this device'
                  : 'Reads ro.boot.warranty_bit over USB ADB'}
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-slate-200 bg-white">
              <div className="text-xs font-medium text-slate-500">Knox Guard (KG) State</div>
              <div className="text-lg font-bold font-mono tabular-nums mt-1 text-slate-900">
                {hwSnap ? hwSnap.kgState : 'Awaiting Probe'}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {hwSnap ? `EM DID: ${hwSnap.emDid}` : 'Reads ro.boot.kg.state & ro.boot.em.did'}
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-slate-200 bg-white">
              <div className="text-xs font-medium text-slate-500">Knox Vault / StrongBox</div>
              <div className="text-lg font-bold font-mono tabular-nums mt-1 text-slate-900">
                {hwSnap
                  ? hwSnap.strongBoxPresent
                    ? 'StrongBox Active'
                    : hwSnap.keystoreType
                  : 'Awaiting Probe'}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {hwSnap ? `Verified Boot: ${hwSnap.verifiedBootState}` : 'Checks hardware StrongBox TEE & Keymaster'}
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-slate-200 bg-white">
              <div className="text-xs font-medium text-slate-500">One UI &amp; Regional CSC</div>
              <div className="text-lg font-bold font-mono tabular-nums mt-1 text-slate-900">
                {hwSnap ? `${hwSnap.cscSalesCode} · SDK ${hwSnap.sdkLevel}` : 'Awaiting Probe'}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {hwSnap
                  ? `Android ${hwSnap.androidVersion} · One UI ${hwSnap.oneUiVersion}`
                  : 'Reads ro.csc.sales_code & ro.build.version.oneui'}
              </div>
            </div>
          </div>

          {/* Two-Column Action & Receipt Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">Live Samsung Knox ADB Operations</h2>
                <span className="text-xs text-slate-500">Executes on connected handset</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isRunningAction}
                  onClick={() =>
                    void runLiveShell(
                      'Probe Attached USB',
                      'getprop ro.product.model ; getprop ro.boot.warranty_bit ; getprop ro.boot.kg.state ; getprop ro.csc.sales_code'
                    )
                  }
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left text-xs cursor-pointer"
                >
                  <div className="font-semibold text-slate-900">Quick e-Fuse &amp; KG Check</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Warranty bit, KG state &amp; CSC</div>
                </button>

                <button
                  type="button"
                  disabled={isRunningAction}
                  onClick={() =>
                    void runLiveShell(
                      'Check KME & Enterprise Owners',
                      'dpm list-owners ; settings get global knox_provisioning_completed ; settings get global sec_setupwizard_complete'
                    )
                  }
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left text-xs cursor-pointer"
                >
                  <div className="font-semibold text-slate-900">Audit Device Owners &amp; KME</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Checks DPC, KME &amp; OOBE flags</div>
                </button>

                <button
                  type="button"
                  disabled={isRunningAction}
                  onClick={() =>
                    void runLiveShell(
                      'Trigger KME Check-In',
                      'am broadcast -a com.sec.knox.action.KME_ENROLL_CHECK'
                    )
                  }
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left text-xs cursor-pointer"
                >
                  <div className="font-semibold text-slate-900">Trigger KME Sync Broadcast</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Dispatches KME_ENROLL_CHECK</div>
                </button>

                <button
                  type="button"
                  disabled={isRunningAction}
                  onClick={() =>
                    void runLiveShell(
                      'Mark Knox Provisioning Complete',
                      'settings put global sec_setupwizard_complete 1 && settings put global knox_provisioning_completed 1'
                    )
                  }
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left text-xs cursor-pointer"
                >
                  <div className="font-semibold text-slate-900">Complete SecSetupWizard</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Writes sec_setupwizard_complete=1</div>
                </button>
              </div>

              {adbOutput && (
                <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-950 text-emerald-400 text-xs font-mono overflow-x-auto whitespace-pre-wrap max-h-60">
                  {adbOutput}
                </pre>
              )}
            </div>

            {/* Hardware Inspection Table & Receipt */}
            <div className="lg:col-span-6 p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">Hardware Telemetry &amp; Installed Knox Agents</h2>
                {hwSnap && (
                  <button
                    type="button"
                    onClick={handleDownloadAttestationReceipt}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-600" />
                    <span>Export Attestation JSON</span>
                  </button>
                )}
              </div>

              {!hwSnap ? (
                <div className="p-8 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-2.5">
                  <Smartphone className="w-7 h-7 text-slate-400 mx-auto" />
                  <div className="text-xs font-semibold text-slate-700">
                    Connect a Samsung Galaxy handset to inspect live Knox hardware registers
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Click &ldquo;Probe Samsung USB&rdquo; above to read e-Fuse warranty bit, Knox Guard state, StrongBox Vault, and active Knox system agents over WebUSB ADB or your Host Companion Bridge.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs text-left">
                      <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                        <tr>
                          <td className="px-3 py-2 text-slate-500 font-sans">Device &amp; Bootloader</td>
                          <td className="px-3 py-2 text-slate-900">{hwSnap.model} · {hwSnap.bootloader}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2 text-slate-500 font-sans">Flash Lock &amp; VBMeta</td>
                          <td className="px-3 py-2 text-slate-900">{hwSnap.flashLocked} · vbmeta={hwSnap.vbmetaState}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2 text-slate-500 font-sans">Device Owners (DPM)</td>
                          <td className="px-3 py-2 text-slate-900 break-all">{hwSnap.deviceOwners}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2 text-slate-500 font-sans">Knox Packages ({hwSnap.knoxPackages.length})</td>
                          <td className="px-3 py-2 text-slate-700 break-all">
                            {hwSnap.knoxPackages.length > 0 ? hwSnap.knoxPackages.slice(0, 8).join(', ') : 'None found'}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2 text-slate-500 font-sans">SHA-256 Receipt</td>
                          <td className="px-3 py-2 text-blue-700 break-all">{hwSnap.receiptSha256}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: KNOX GUARD (KG) COMMAND & LEASE CLEARANCE                      */}
      {/* ===================================================================== */}
      {subTab === 'knox_guard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Cloud KG Dispatcher */}
            <div className="lg:col-span-6 p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">Knox Guard Cloud Lease &amp; Lock Actions</h2>
                <span className="text-xs text-slate-500">via /api/v1/knox/dispatch</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">Target IMEI</label>
                  <input
                    type="text"
                    value={kgTargetImei}
                    onChange={(e) => setKgTargetImei(e.target.value)}
                    placeholder="35xxxxxxxxxxxxx"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">Target Serial</label>
                  <input
                    type="text"
                    value={kgTargetSerial}
                    onChange={(e) => setKgTargetSerial(e.target.value)}
                    placeholder="R5CX..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">
                  Blink / Payment Reminder Message
                </label>
                <input
                  type="text"
                  value={kgBlinkMessage}
                  onChange={(e) => setKgBlinkMessage(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">Lock Screen Notice</label>
                  <input
                    type="text"
                    value={kgLockMessage}
                    onChange={(e) => setKgLockMessage(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">Support Contact Phone</label>
                  <input
                    type="text"
                    value={kgPhoneContact}
                    onChange={(e) => setKgPhoneContact(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={kgBusy}
                  onClick={() =>
                    void dispatchKnoxCloudApi('kg', 'kg_list', kgCloudPayload, setKgApiResult)
                  }
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                >
                  Query KG Status
                </button>
                <button
                  type="button"
                  disabled={kgBusy}
                  onClick={() =>
                    void dispatchKnoxCloudApi('kg', 'kg_blink', kgCloudPayload, setKgApiResult)
                  }
                  className="px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-800 cursor-pointer whitespace-nowrap"
                >
                  Send Reminder Blink
                </button>
                <button
                  type="button"
                  disabled={kgBusy}
                  onClick={() =>
                    void dispatchKnoxCloudApi(
                      'kg',
                      'kg_lock',
                      { ...kgCloudPayload, message: kgLockMessage },
                      setKgApiResult
                    )
                  }
                  className="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-800 cursor-pointer whitespace-nowrap"
                >
                  Lock KG Device
                </button>
                <button
                  type="button"
                  disabled={kgBusy}
                  onClick={() =>
                    void dispatchKnoxCloudApi('kg', 'kg_unlock', kgCloudPayload, setKgApiResult)
                  }
                  className="px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-800 cursor-pointer whitespace-nowrap"
                >
                  Unlock KG Device
                </button>
                <button
                  type="button"
                  disabled={kgBusy}
                  onClick={() =>
                    void dispatchKnoxCloudApi('kg', 'kg_complete', kgCloudPayload, setKgApiResult)
                  }
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Complete / Release Lease
                </button>
              </div>

              {!knoxAccessToken.trim() && (
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600 flex items-center justify-between gap-2">
                  <span>Load or sign your Knox Cloud Access Token in the Knox Cloud tab to execute live KG calls.</span>
                  <button
                    type="button"
                    onClick={() => setSubTab('knox_cloud')}
                    className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-semibold text-xs whitespace-nowrap cursor-pointer"
                  >
                    Configure Auth
                  </button>
                </div>
              )}

              {kgApiResult && (
                <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-950 text-cyan-300 text-xs font-mono overflow-x-auto max-h-56 whitespace-pre-wrap">
                  {kgApiResult}
                </pre>
              )}
            </div>

            {/* Right: Physical USB & Pre-Wipe KG Triage + State Table */}
            <div className="lg:col-span-6 p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">On-Device KG Client Triage &amp; Authorized Recovery</h2>
                {onOpenOdin && (
                  <button
                    type="button"
                    onClick={onOpenOdin}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Open Odin 4-File Flasher
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isRunningAction}
                  onClick={() =>
                    void runLiveShell(
                      'KG Bootloader Token Probe',
                      'getprop ro.boot.kg.state ; getprop ro.boot.em.did ; getprop ro.boot.em.model ; dumpsys package com.samsung.android.kgclient | head -n 25'
                    )
                  }
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left text-xs cursor-pointer"
                >
                  <div className="font-semibold text-slate-900">Inspect KG Client &amp; EM DID</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Reads com.samsung.android.kgclient</div>
                </button>

                <button
                  type="button"
                  disabled={isRunningAction}
                  onClick={() =>
                    void runLiveShell(
                      'Authorized KG Unenroll Intent',
                      'am broadcast -a com.sec.knox.action.KG_UNENROLL && getprop ro.boot.kg.state'
                    )
                  }
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-left text-xs cursor-pointer"
                >
                  <div className="font-semibold text-slate-900">Dispatch KG_UNENROLL Intent</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Triggers authorized KG re-evaluation</div>
                </button>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">KG State</th>
                      <th className="px-3 py-2 font-semibold">Hardware Meaning &amp; Policy Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {KG_LIFECYCLE_STATES.map((row) => (
                      <tr key={row.state}>
                        <td className="px-3 py-2 font-mono font-bold text-slate-900 whitespace-nowrap align-top">
                          {row.state}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          <div className="font-medium text-slate-800">{row.meaning}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">{row.behavior}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {adbOutput && (
                <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-950 text-emerald-400 text-xs font-mono overflow-x-auto max-h-48 whitespace-pre-wrap">
                  {adbOutput}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: KNOX MATRIX (CROSS-DEVICE TRUST CHAIN & ISOLATION)             */}
      {/* ===================================================================== */}
      {subTab === 'knox_matrix' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Trust Chain Registration & On-Device Probe */}
            <div className="lg:col-span-5 p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">Knox Matrix Trust Chain Nodes</h2>
                <button
                  type="button"
                  disabled={matrixBusy}
                  onClick={() => void handleProbeKnoxMatrixOnUsb()}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {matrixBusy ? 'Probing…' : 'Probe USB Matrix Agents'}
                </button>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Knox Matrix establishes a private cross-device Trust Chain across Galaxy phones, tablets, Smart TVs, and Bespoke appliances for Passkey/Credential Sync, E2EE Cloud Backup, and automated Cross-Device Threat Isolation.
              </p>

              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">Node Model Name</label>
                    <input
                      type="text"
                      value={newNodeName}
                      onChange={(e) => setNewNodeName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-600 block mb-1">Device Class</label>
                    <select
                      value={newNodeCategory}
                      onChange={(e) => setNewNodeCategory(e.target.value as KnoxMatrixNode['category'])}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                    >
                      <option value="Galaxy Phone">Galaxy Phone</option>
                      <option value="Galaxy Tab">Galaxy Tab</option>
                      <option value="Galaxy Watch">Galaxy Watch</option>
                      <option value="Samsung TV">Samsung TV (Tizen)</option>
                      <option value="Bespoke Appliance">Bespoke / SmartThings</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">Serial / Device Node ID</label>
                  <input
                    type="text"
                    value={newNodeSerial}
                    onChange={(e) => setNewNodeSerial(e.target.value)}
                    placeholder="e.g. R5CX4028ABC or SMARTTHINGS-NODE-01"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddMatrixNode(false)}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Register Node</span>
                  </button>
                  {hwSnap && (
                    <button
                      type="button"
                      onClick={() => handleAddMatrixNode(true)}
                      className="px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Usb className="w-3.5 h-3.5" />
                      <span>Import Probed USB Device</span>
                    </button>
                  )}
                </div>
              </div>

              {matrixAuditOutput && (
                <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-950 text-emerald-400 text-xs font-mono overflow-x-auto max-h-52 whitespace-pre-wrap">
                  {matrixAuditOutput}
                </pre>
              )}
            </div>

            {/* Right: Registered Trust Chain Ledger & Isolation Actions */}
            <div className="lg:col-span-7 p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Trust Chain Ledger &amp; Cross-Device Quarantine ({matrixNodes.length})
                </h2>
                <button
                  type="button"
                  disabled={isRunningAction}
                  onClick={() =>
                    void runLiveShell(
                      'Quarantine Multi-Device Continuity on Flagged USB Handset',
                      'settings put system mcf_continuity 0 && settings put system nearby_scanning_enabled 0 && echo "Continuity & Nearby Share isolated on target device."'
                    )
                  }
                  className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Isolate USB Continuity Links
                </button>
              </div>

              {matrixNodes.length === 0 ? (
                <div className="p-8 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-2">
                  <Network className="w-7 h-7 text-slate-400 mx-auto" />
                  <div className="text-xs font-semibold text-slate-700">No Trust Chain nodes registered yet</div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Add devices manually or probe a connected Samsung handset via USB and import its hardware attestation state directly into the Trust Chain ledger.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Node</th>
                        <th className="px-3 py-2 font-semibold">Serial / ID</th>
                        <th className="px-3 py-2 font-semibold">e-Fuse</th>
                        <th className="px-3 py-2 font-semibold">Trust State</th>
                        <th className="px-3 py-2 font-semibold text-right">Quarantine</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {matrixNodes.map((node) => (
                        <tr key={node.id}>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-slate-900">{node.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {node.category} · {node.credentialSync ? 'Credential Sync On' : 'Sync Off'}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700">{node.serialOrId}</td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700">{node.warrantyBit}</td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`font-semibold ${
                                node.trustChainState === 'Trusted'
                                  ? 'text-emerald-700'
                                  : node.trustChainState === 'Isolated'
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {node.trustChainState}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleMatrixIsolation(node.id)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer"
                            >
                              {node.trustChainState === 'Isolated' ? 'Restore Trust' : 'Isolate Node'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setMatrixNodes((prev) => prev.filter((x) => x.id !== node.id))}
                              className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-rose-50 text-slate-500 hover:text-rose-700 cursor-pointer"
                              aria-label={`Remove ${node.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {adbOutput && (
                <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-950 text-emerald-400 text-xs font-mono overflow-x-auto max-h-40 whitespace-pre-wrap">
                  {adbOutput}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: KNOX CLOUD PORTAL & API SUITE (KME · KC · E-FOTA · KAI)        */}
      {/* ===================================================================== */}
      {subTab === 'knox_cloud' && (
        <div className="space-y-6">
          {/* Row 1: Knox Cloud Auth & JWT Token Studio */}
          <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Samsung Knox Cloud Authentication (RS512 JWT Client Assertion &amp; Bearer Token)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Keys are held strictly in browser memory and signed server-side via /api/v1/knox/token (official *.samsungknox.com endpoints only).
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleGenerateRsaKeypair()}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5 text-blue-600" />
                <span>Generate RSA-2048 Keypair</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Knox Regional Endpoint</label>
                <select
                  value={cloudRegionOrigin}
                  onChange={(e) => setCloudRegionOrigin(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {KNOX_CLOUD_REGIONS.map((r) => (
                    <option key={r.id} value={r.origin}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Knox Client Identifier</label>
                <input
                  type="text"
                  value={knoxClientId}
                  onChange={(e) => setKnoxClientId(e.target.value)}
                  placeholder="From Knox Admin Portal"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">Knox Access Token (Bearer / x-knox-apitoken)</label>
                <input
                  type="password"
                  value={knoxAccessToken}
                  onChange={(e) => setKnoxAccessToken(e.target.value)}
                  placeholder="Paste or generate via Exchange Live"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">PKCS#8 Private Key (PEM, Memory Only)</label>
                <textarea
                  rows={3}
                  value={knoxPrivateKeyPem}
                  onChange={(e) => setKnoxPrivateKeyPem(e.target.value)}
                  placeholder="-----BEGIN PRIVATE KEY-----"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-600">Base64 Public Key (SPKI for Knox Portal)</label>
                  {knoxPublicKeyB64 && (
                    <button
                      type="button"
                      onClick={() => handleCopy(knoxPublicKeyB64, 'knox_pub')}
                      className="text-xs text-blue-600 font-semibold cursor-pointer"
                    >
                      {copiedKey === 'knox_pub' ? 'Copied' : 'Copy Public Key'}
                    </button>
                  )}
                </div>
                <textarea
                  rows={3}
                  value={knoxPublicKeyB64}
                  onChange={(e) => setKnoxPublicKeyB64(e.target.value)}
                  placeholder="Base64 SPKI public key"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={cloudBusy}
                onClick={() => void handleSignOrExchangeKnoxToken(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
              >
                Sign Client Assertion JWT
              </button>
              <button
                type="button"
                disabled={cloudBusy}
                onClick={() => void handleSignOrExchangeKnoxToken(true)}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {cloudBusy ? 'Connecting…' : 'Exchange for Live Knox Access Token'}
              </button>
              {signedJwtPreview && (
                <button
                  type="button"
                  onClick={() => handleCopy(signedJwtPreview, 'signed_jwt')}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'signed_jwt' ? 'Copied JWT' : 'Copy Signed JWT'}
                </button>
              )}
            </div>
          </div>

          {/* Row 2: KME, E-FOTA & Knox Configure Orchestrators */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* KME */}
            <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Knox Mobile Enrollment (KME)</h3>
              <p className="text-xs text-slate-500">Zero-touch claim, profile assignment, and ITAD unassign before resale.</p>
              <div className="space-y-2">
                <input
                  type="text"
                  value={kmeProfileId}
                  onChange={(e) => setKmeProfileId(e.target.value)}
                  placeholder="KME Profile ID"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={kmeImeiInput}
                    onChange={(e) => setKmeImeiInput(e.target.value)}
                    placeholder="IMEI"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={kmeSerialInput}
                    onChange={(e) => setKmeSerialInput(e.target.value)}
                    placeholder="Serial"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>
                <input
                  type="text"
                  value={kmeTag}
                  onChange={(e) => setKmeTag(e.target.value)}
                  placeholder="Enrollment Tag"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void dispatchKnoxCloudApi('kme', 'list_profiles')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
                >
                  List Profiles
                </button>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void dispatchKnoxCloudApi('kme', 'list_devices')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
                >
                  List Devices
                </button>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() =>
                    void dispatchKnoxCloudApi('kme', 'upload_devices', JSON.parse(kmePayloadPreview))
                  }
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Upload / Claim
                </button>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() =>
                    void dispatchKnoxCloudApi('kme', 'unassign_devices', {
                      deviceIds: [kmeImeiInput.trim() || kmeSerialInput.trim()].filter(Boolean),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold cursor-pointer"
                >
                  Unassign (ITAD)
                </button>
              </div>
              <pre className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-800 overflow-x-auto">
                {kmePayloadPreview}
              </pre>
            </div>

            {/* E-FOTA */}
            <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Knox E-FOTA (Enterprise Firmware)</h3>
              <p className="text-xs text-slate-500">Pin Galaxy OS security patch &amp; CSC build versions across depots.</p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={efotaTargetCsc}
                  onChange={(e) => setEfotaTargetCsc(e.target.value.toUpperCase())}
                  placeholder="CSC (XSA, TEL)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
                <input
                  type="text"
                  value={efotaTargetBuild}
                  onChange={(e) => setEfotaTargetBuild(e.target.value.toUpperCase())}
                  placeholder="PDA Build Version"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void dispatchKnoxCloudApi('efota', 'efota_campaigns')}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  Fetch E-FOTA Campaigns
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(efotaPolicyJson, 'efota_json')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
                >
                  {copiedKey === 'efota_json' ? 'Copied Policy' : 'Copy Policy JSON'}
                </button>
              </div>
              <pre className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-800 overflow-x-auto">
                {efotaPolicyJson}
              </pre>
            </div>

            {/* Knox Configure & KAI */}
            <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Knox Configure (KC) &amp; Asset Intelligence</h3>
              <p className="text-xs text-slate-500">Purpose-built ProKiosk, Samsung DeX auto-dock, and KAI telemetry.</p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'prokiosk' as const, label: 'ProKiosk' },
                  { id: 'dex_auto' as const, label: 'DeX Auto' },
                  { id: 'xcover_key' as const, label: 'XCover Key' },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setKcDeviceAction(mode.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      kcDeviceAction === mode.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void dispatchKnoxCloudApi('kc', 'kc_profiles')}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  List KC Profiles
                </button>
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void dispatchKnoxCloudApi('kai', 'kai_health')}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
                >
                  Query KAI Devices
                </button>
              </div>
              <pre className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-800 overflow-x-auto">
                {kcPayloadJson}
              </pre>
            </div>
          </div>

          {cloudResponse && (
            <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">Knox Cloud API Response</span>
                <button
                  type="button"
                  onClick={() => handleCopy(cloudResponse, 'cloud_resp')}
                  className="text-xs font-semibold text-blue-600 cursor-pointer"
                >
                  {copiedKey === 'cloud_resp' ? 'Copied' : 'Copy Response'}
                </button>
              </div>
              <pre className="p-3.5 rounded-xl border border-slate-200 bg-slate-950 text-cyan-300 text-xs font-mono overflow-x-auto max-h-72 whitespace-pre-wrap">
                {cloudResponse}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: KNOX VAULT, DualDAR, PROKIOSK & FULL PLATFORM MATRIX           */}
      {/* ===================================================================== */}
      {subTab === 'vault_sdk' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {KNOX_ECOSYSTEM_PLATFORMS.map((item) => (
              <div
                key={item.id}
                className="p-5 rounded-2xl border border-slate-200 bg-white flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="text-xs text-slate-500 font-medium">{item.layer}</div>
                  <h3 className="text-sm font-bold text-slate-900">{item.name}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.summary}</p>
                </div>

                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 truncate">
                    {item.adbCommand}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isRunningAction}
                      onClick={() => void runLiveShell(item.name, item.adbCommand)}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      <span>Run USB Audit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(item.adbCommand, item.id)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      {copiedKey === item.id ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {adbOutput && (
            <pre className="p-4 rounded-2xl border border-slate-200 bg-slate-950 text-emerald-400 text-xs font-mono overflow-x-auto max-h-60 whitespace-pre-wrap">
              {adbOutput}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
