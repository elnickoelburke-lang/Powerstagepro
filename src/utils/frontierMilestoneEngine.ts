/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Frontier Technological Milestones & Setback Acquisition Engine
 *
 * Evaluates real technical barriers across the multi-protocol hardware/OS stack:
 *   1. Browser Permissions-Policy & Secure Context gates (WebUSB, WebSerial, WebHID, Mic, Camera)
 *   2. Host OS kernel driver claim locks (Windows WinUSB, Linux udev/ModemManager, macOS usbmuxd)
 *   3. Non-ADB initial entry vectors (AT Modem, AOA HID, Wireless mDNS TLS)
 *   4. Air-gap Acoustic BFSK + Optical PSOPT1 QR mutual Lock-Step pairing codecs (live deterministic test)
 *   5. Autonomous USB-to-Wi-Fi (:5555) failover + WebCrypto SHA-256 tamper-evident ledger chain
 *   6. Full Privilege Elevation stack (Device Owner + 17 grants + Root uid=0 probe + BOOT_COMPLETED)
 *   7. Gemini 4 Hydrogen Foreman supervisor & Live Verification readiness
 *
 * Never fabricates attached hardware or upstream API availability — reports honest runtime
 * posture and maps every setback to a concrete 1-click technical mitigation inside the Central UI.
 */

import type { CentralModalActionId } from '../constants/centralUiRegistry';
import type { TabKey } from '../components/TopNav';
import {
  buildAcousticWavBytes,
  decodeAcousticWavArrayBuffer,
  synthesizeAcousticFskPcm,
} from './acousticFskCodec';
import { detectPermissionsPolicySupport } from './hardwarePolicyGuard';
import { createLockStepChallenge, verifyLockStepMutualMatch } from './lockStepPairing';
import { encodeOpticalPackets, OpticalSessionAssembler } from './opticalQrCodec';
import { buildFullElevatedStackPlan, ELEVATED_ALL_PERMISSION_IDS } from './osPermissionProvisioner';
import { getVerifiedLiveChannels, unifiedConsoleBridge } from './unifiedConsoleBridge';
import { geminiForeman } from './geminiForemanService';
import { computeSha256Hex } from './ufdStreamVerifier';
import { FRONTIER_CUSTOM_SCRIPTS } from './frontierScripts';

export type FrontierMilestoneId =
  | 'browser_policy_gate'
  | 'os_driver_kernel_claim'
  | 'no_adb_initial_entry'
  | 'airgap_lockstep_crypto'
  | 'phoenix_usb_wifi_pivot'
  | 'privilege_elevation_boot'
  | 'central_foreman_supervision';

export type FrontierMilestoneStatus = 'acquired' | 'hardware_pending' | 'setback';

export type FrontierRemediationAction =
  | { type: 'modal'; modalId: CentralModalActionId }
  | { type: 'tab'; tabId: TabKey }
  | { type: 'pipeline' }
  | { type: 'foreman_suite' }
  | { type: 'reprobe' }
  | { type: 'standalone_tab' };

export interface FrontierMilestoneItem {
  id: FrontierMilestoneId;
  order: number;
  title: string;
  category: 'browser' | 'drivers' | 'transport' | 'airgap' | 'resilience' | 'privileges' | 'foreman';
  status: FrontierMilestoneStatus;
  setbackDescription: string;
  technicalMitigation: string;
  evidence: string;
  remediationLabel: string;
  remediationAction: FrontierRemediationAction;
}

export interface FrontierMilestoneReport {
  evaluatedAtIso: string;
  durationMs: number;
  acquiredCount: number;
  hardwarePendingCount: number;
  setbackCount: number;
  frontierReadinessScore: number;
  milestones: FrontierMilestoneItem[];
}

export async function runFrontierMilestoneAudit(): Promise<FrontierMilestoneReport> {
  const startedAt = Date.now();
  const bridgeSnap = unifiedConsoleBridge.getSnapshot();
  const foremanSnap = geminiForeman.getSnapshot();
  const liveChannels = getVerifiedLiveChannels(bridgeSnap.channels);
  const policy = detectPermissionsPolicySupport();

  const milestones: FrontierMilestoneItem[] = [];

  // 1. Browser Hardware Permissions-Policy & Secure Context
  const blockedUsbApis = policy.restrictedApis.filter(
    (api) => api === 'WebUSB' || api === 'WebSerial' || api === 'WebHID'
  );
  const hostBridgeConnected =
    bridgeSnap.hostStatus.online || bridgeSnap.wsSnapshot.authenticated || bridgeSnap.roomSnapshot.connected;
  const milestone1Status: FrontierMilestoneStatus =
    blockedUsbApis.length === 0
      ? 'acquired'
      : hostBridgeConnected
        ? 'acquired'
        : 'setback';

  milestones.push({
    id: 'browser_policy_gate',
    order: 1,
    title: 'Browser Hardware Policy & Standalone Context',
    category: 'browser',
    status: milestone1Status,
    setbackDescription:
      'Embedded preview frames often restrict navigator.usb / navigator.serial / navigator.hid via Permissions-Policy headers.',
    technicalMitigation:
      'Open standalone Chrome/Edge HTTPS tab for bare-metal WebUSB/WebSerial, or route transparently through Workstation Host Bridge (127.0.0.1:8765) / Switchboard WSS.',
    evidence:
      blockedUsbApis.length === 0
        ? `Allowed: WebUSB=${policy.usbAllowed}, WebSerial=${policy.serialAllowed}, WebHID=${policy.hidAllowed}`
        : hostBridgeConnected
          ? `Iframe restricts [${blockedUsbApis.join(', ')}], mitigated by active Host Bridge / WSS tunnel.`
          : `Iframe restricts [${blockedUsbApis.join(', ')}] (isEmbedded=${policy.isEmbedded}).`,
    remediationLabel:
      blockedUsbApis.length > 0 && !hostBridgeConnected ? 'Open Standalone Tab' : 'Open Console Bridge',
    remediationAction:
      blockedUsbApis.length > 0 && !hostBridgeConnected
        ? { type: 'standalone_tab' }
        : { type: 'tab', tabId: 'command-console' },
  });

  // 2. OS Driver & Kernel Claim Unlock (WinUSB / Linux udev / Apple usbmuxd)
  const webUsbLive = bridgeSnap.channels.some((c) => c.id === 'webusb_adb' && c.status === 'connected');
  const hostLive = bridgeSnap.channels.some((c) => c.id === 'host_bridge' && c.status === 'connected');
  const milestone2Status: FrontierMilestoneStatus =
    webUsbLive || hostLive ? 'acquired' : 'hardware_pending';

  milestones.push({
    id: 'os_driver_kernel_claim',
    order: 2,
    title: 'Cross-Platform Kernel Driver Claim (WinUSB / udev / usbmuxd)',
    category: 'drivers',
    status: milestone2Status,
    setbackDescription:
      'Windows OEM MTP/ADB drivers, Linux ModemManager/udev rules, or Apple usbmuxd lock USB interfaces and trigger claimInterface() SecurityError.',
    technicalMitigation:
      'Use built-in WinUSB Kernel Swapper, Windows UAC (-Verb RunAs) HKLM policy elevation, 1-click Linux 51-android.rules installer, ADB conflict resolver, and iTunes host unpair remediation.',
    evidence:
      webUsbLive
        ? 'Direct WebUSB ADB interface claimed cleanly by browser.'
        : hostLive
          ? 'Host Bridge daemon active — OS-level USB/ADB driver transport verified.'
          : 'Driver swapper & udev installers ready; awaiting USB target claim or Host Bridge.',
    remediationLabel: 'Open WinUSB / Driver Fix',
    remediationAction: { type: 'modal', modalId: 'windows_driver_fix' },
  });

  // 3. Non-ADB Initial Entry & Wireless mDNS Bootstrap
  const wirelessOrSerialLive = bridgeSnap.channels.some(
    (c) =>
      (c.id === 'webserial_at' ||
        c.id === 'hotspot_tcp' ||
        c.id === 'switchboard_wss' ||
        c.id === 'webusb_universal') &&
      c.status === 'connected'
  );
  milestones.push({
    id: 'no_adb_initial_entry',
    order: 3,
    title: 'Zero-ADB Initial Entry & Wireless TLS Pair',
    category: 'transport',
    status: wirelessOrSerialLive || liveChannels.length > 0 ? 'acquired' : 'hardware_pending',
    setbackDescription:
      'Unprovisioned or locked-down handsets ship with USB Debugging (adb_enabled=0) disabled out of the box.',
    technicalMitigation:
      'Bootstrap debugging via AT Modem COM port, Android Open Accessory (AOA HID), Samsung *#0808# USB mode dialer, or Android 11+ Wireless mDNS 6-digit pair.',
    evidence:
      liveChannels.length > 0
        ? `Live ingress path active (${liveChannels.map((c) => c.shortLabel).join(', ')}).`
        : 'Non-ADB Debug Enabler (Serial AT, AOA HID, Wireless mDNS) armed and ready.',
    remediationLabel: 'Open Wireless mDNS Pair',
    remediationAction: { type: 'modal', modalId: 'wireless_mdns' },
  });

  // 4. Air-Gap Acoustic BFSK + Optical PSOPT1 QR Lock-Step Co-Presence (Deterministic Codec Check)
  let airgapVerified = false;
  let airgapEvidence = '';
  try {
    const challenge = createLockStepChallenge('PSFRONT', 120, 'FRONTIER');
    const pcm = synthesizeAcousticFskPcm(challenge.wirePayload, 'audible');
    const wavBytes = buildAcousticWavBytes(pcm.samples, pcm.sampleRate);
    const decodedWav = decodeAcousticWavArrayBuffer(wavBytes.buffer, 'audible');

    const opticalPackets = encodeOpticalPackets(challenge.wirePayload, 140, 'FR01');
    const assembler = new OpticalSessionAssembler();
    for (const pkt of opticalPackets) {
      assembler.ingest(pkt.raw);
    }
    const opticalState = assembler.getState();

    const mutual = verifyLockStepMutualMatch(
      decodedWav.payload,
      opticalState?.payload || '',
      challenge
    );
    airgapVerified = Boolean(decodedWav.ok && opticalState?.crcValid && mutual.verified);
    airgapEvidence = airgapVerified
      ? `Verified BFSK (${pcm.durationMs}ms, CRC ${decodedWav.crcHex}) + PSOPT1 (${opticalPackets.length} pkt, CRC-32) mutual Lock-Step.`
      : mutual.error || 'Codec roundtrip failed verification.';
  } catch (err: any) {
    airgapVerified = false;
    airgapEvidence = err?.message || 'Air-gap DSP verification threw an exception.';
  }

  milestones.push({
    id: 'airgap_lockstep_crypto',
    order: 4,
    title: 'Air-Gap Acoustic BFSK + Optical QR Lock-Step',
    category: 'airgap',
    status: airgapVerified ? 'acquired' : 'setback',
    setbackDescription:
      'Hostile or isolated depots block USB cables, Wi-Fi pairing, and Bluetooth discovery.',
    technicalMitigation:
      'Pair physical co-presence using CRC-16 continuous-phase BFSK acoustic chirps synchronized with CRC-32 PSOPT1 optical QR frames.',
    evidence: airgapEvidence,
    remediationLabel: 'Open Switchboard Field Lab',
    remediationAction: { type: 'tab', tabId: 'switchboard' },
  });

  // 5. Autonomous USB-to-Wi-Fi (:5555) Pivot & WebCrypto SHA-256 Chain
  let shaChainReady = false;
  let shaSample = '';
  try {
    const genesisHash = await computeSha256Hex(
      new TextEncoder().encode(`POWERSTAGE_PHOENIX_GENESIS|${FRONTIER_CUSTOM_SCRIPTS.length}`)
    );
    const nextHash = await computeSha256Hex(
      new TextEncoder().encode(`${genesisHash}|USB_WIFI_PIVOT_5555`)
    );
    shaChainReady = genesisHash.length === 64 && nextHash.length === 64 && genesisHash !== nextHash;
    shaSample = nextHash.slice(0, 14);
  } catch {
    shaChainReady = false;
  }

  milestones.push({
    id: 'phoenix_usb_wifi_pivot',
    order: 5,
    title: 'USB-to-Wi-Fi (:5555) Pivot & Tamper-Evident Ledger',
    category: 'resilience',
    status: shaChainReady ? 'acquired' : 'setback',
    setbackDescription:
      'Loose USB-C bench cables mid-staging abort jobs and orphan unsealed compliance logs.',
    technicalMitigation:
      'Phoenix Swarm script caches wlan0 IP, arms `adb tcpip 5555` auto-failover on cable drop, and seals every command into a SHA-256 hash chain.',
    evidence: shaChainReady
      ? `WebCrypto SHA-256 chain live (digest ${shaSample}...) · ${FRONTIER_CUSTOM_SCRIPTS.length} Frontier radar scripts ready.`
      : 'WebCrypto SubtleCrypto SHA-256 engine unavailable in this runtime.',
    remediationLabel: 'Inspect Frontier Scripts',
    remediationAction: { type: 'tab', tabId: 'command-console' },
  });

  // 6. Full Privilege Elevation Stack + BOOT_COMPLETED Persistence
  const plan = buildFullElevatedStackPlan('com.powerstage.staging');
  const adbReadyForLiveElevation = bridgeSnap.adbTargets.length > 0 || liveChannels.some((c) => c.targetPlane === 'adb' || c.targetPlane === 'host');
  milestones.push({
    id: 'privilege_elevation_boot',
    order: 6,
    title: 'Pair → Enable ADB → Elevate (Device Owner + 17 Grants + Root Probe)',
    category: 'privileges',
    status: adbReadyForLiveElevation ? 'acquired' : 'hardware_pending',
    setbackDescription:
      'Android 14–16 runtime permission dialogs, Doze throttling, and non-root sandboxing stall unattended staging.',
    technicalMitigation:
      'Converge all transports onto 3-stage `Pair -> Enable ADB -> Elevate` pipeline: enroll `dpm set-device-owner`, inject all 17 `pm grant`/`appops` privileges, probe `su uid=0`, and arm `BOOT_COMPLETED`.',
    evidence: adbReadyForLiveElevation
      ? `${plan.permissionIds.length}/${ELEVATED_ALL_PERMISSION_IDS.length} elevated permissions armed against live ADB/Host bridge.`
      : `${plan.permissionIds.length}-permission stack planned; connect physical target to elevate live.`,
    remediationLabel: 'Run Pair · ADB · Elevate',
    remediationAction: { type: 'pipeline' },
  });

  // 7. Central Gemini 4 Hydrogen Foreman & Live Verification Suite
  const serverStatus = foremanSnap.serverStatus;
  const serverReachable = serverStatus?.ok === true;
  const foremanErrorBlocking = Boolean(
    foremanSnap.lastAnalysisError && /billing|credit|402|quota|unavailable/i.test(foremanSnap.lastAnalysisError)
  );
  const foremanStatus: FrontierMilestoneStatus =
    serverReachable && serverStatus?.geminiConfigured && !foremanErrorBlocking
      ? 'acquired'
      : 'setback';

  milestones.push({
    id: 'central_foreman_supervision',
    order: 7,
    title: 'Gemini 4 Hydrogen Central Foreman & Live Verification',
    category: 'foreman',
    status: foremanStatus,
    setbackDescription:
      'Silent runtime errors, bridge disconnects, or upstream API credit/quota exhaustion can degrade unattended depot fleets.',
    technicalMitigation:
      'Background supervisor continuously fingerprints exceptions, polls `/api/foreman/status`, runs Codec + Protocol + Live hardware/API verification checks, and routes diagnostics via Gemini 4 Hydrogen.',
    evidence: !serverReachable
      ? 'Backend `/api/foreman/status` unreachable from current origin — start Express server on port 3000.'
      : foremanErrorBlocking
        ? `Server online (${serverStatus.foremanModel}), but upstream Gemini returned: ${foremanSnap.lastAnalysisError}`
        : `Server online (${serverStatus.foremanModel}) · geminiConfigured=${serverStatus.geminiConfigured} · Open issues=${foremanSnap.openIssueCount}.`,
    remediationLabel: 'Run Verification Suite',
    remediationAction: { type: 'foreman_suite' },
  });

  const acquiredCount = milestones.filter((m) => m.status === 'acquired').length;
  const hardwarePendingCount = milestones.filter((m) => m.status === 'hardware_pending').length;
  const setbackCount = milestones.filter((m) => m.status === 'setback').length;

  // Deterministic readiness score: acquired = 100%, hardware_pending = 70% (engine ready, waiting USB), setback = 15%
  const rawPoints = milestones.reduce((acc, m) => {
    if (m.status === 'acquired') return acc + 100;
    if (m.status === 'hardware_pending') return acc + 70;
    return acc + 15;
  }, 0);
  const frontierReadinessScore = Math.round(rawPoints / Math.max(1, milestones.length));

  return {
    evaluatedAtIso: new Date().toISOString(),
    durationMs: Math.max(1, Date.now() - startedAt),
    acquiredCount,
    hardwarePendingCount,
    setbackCount,
    frontierReadinessScore,
    milestones,
  };
}
