/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Unified Control Framework (UCM-6) & Custom Framework Model Engine
 *
 * A domain-specific 6-plane layered network & mobile-device control architecture
 * that converges hardware boot stages (BootROM/Fastboot/Recovery/OOBE/System),
 * browser WebUSB/WebSerial/WebHID arbitration, multi-protocol transport fabrics
 * (UDP/QUIC/SCTP/DCCP/TCP/WSS), identity/authority planes, and the reactive
 * unified system stream alongside classical OSI-7 and TCP/IP-4 reference models.
 */

import type { OsiLayerNum, SystemStreamEvent } from './unifiedSystemStream';

export interface FrameworkPlaneSpec {
  id: string;
  order: number;
  code: string;
  name: string;
  tagline: string;
  description: string;
  mappedOsiLayers: OsiLayerNum[];
  mappedTcpIpLayer: string;
  mobileBootStages: string[];
  protocolsAndBridges: string[];
  failureDomain: string;
  remediationPlaybook: string;
}

export interface FrameworkModelSpec {
  id: string;
  name: string;
  shortCode: string;
  version: string;
  author: string;
  isBuiltIn: boolean;
  description: string;
  planes: FrameworkPlaneSpec[];
  createdAtIso: string;
}

export interface CrossModelAlignmentRow {
  ucm6Code: string;
  ucm6Name: string;
  osiLayers: string;
  impervaGroup: string;
  tcpIpLayer: string;
  mobileControlArtifact: string;
}

export interface FrameworkPlaneRuntimeMetrics {
  planeId: string;
  code: string;
  name: string;
  totalHits: number;
  successHits: number;
  errorHits: number;
  lastEventSummary?: string;
  lastEventIso?: string;
  healthStatus: 'idle' | 'active' | 'degraded';
}

export const UCM6_FRAMEWORK_MODEL: FrameworkModelSpec = {
  id: 'powerstage-ucm6',
  name: 'PowerStage Unified Control Model (UCM-6)',
  shortCode: 'UCM-6',
  version: '1.0.0',
  author: 'PowerStage Core Architecture',
  isBuiltIn: true,
  description:
    '6-Plane Mobile Device Convergence Model extending OSI-7 and TCP/IP-4 with silicon boot stages, USB bus arbitration, 14-channel transport fabrics, Android/Apple device authority, and reactive system-stream auto-healing.',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  planes: [
    {
      id: 'm1_substrate',
      order: 1,
      code: 'M1',
      name: 'Silicon, BootStage & Air-Gap Substrate',
      tagline: 'Physical signaling + mobile power-on boot states',
      description:
        'Governs physical wires, RF/acoustic transducers, and silicon bootROM entry states prior to or independent of OS networking.',
      mappedOsiLayers: [1],
      mappedTcpIpLayer: 'Network Access / Physical Hardware',
      mobileBootStages: ['Power-Off / Charging', 'BootROM EDL / MTK BROM', 'Fastboot Bootloader', 'Recovery / Sideload', 'OOBE Air-Gap'],
      protocolsAndBridges: ['USB-C NRZI SYNC', 'RS-232 UART / WebSerial', 'WebHID', 'Acoustic BFSK (1700/2400Hz)', 'Optical 6-Tap QR', 'IEEE 802.3 Preamble/SFD'],
      failureDomain: 'Charge-only cables, unpowered ports, locked bootloader, wrong VID/PID mode',
      remediationPlaybook: 'Verify OTG data lines, re-enter Fastboot/EDL key combo, switch UART baud (115200/921600), or fallback to Acoustic/6-Tap Optical L1.',
    },
    {
      id: 'm2_arbitration',
      order: 2,
      code: 'M2',
      name: 'Bus Arbitration & Link Encapsulation',
      tagline: 'USB composite interface ownership + IEEE 802.2 LLC / 802.3 MAC framing',
      description:
        'Resolves OS/host driver contention on composite USB endpoints and enforces Layer 2 Ethernet/ARP/VLAN framing and FCS integrity.',
      mappedOsiLayers: [2],
      mappedTcpIpLayer: 'Network Access / Data Link',
      mobileBootStages: ['Composite USB Enumeration (ADB+MTP+AOA+CDC)', 'Local LAN Neighbor Discovery'],
      protocolsAndBridges: ['WebUSB Interface Claim', 'adb kill-server Contention Lock', 'Ethernet II LLC 802.2 / MAC 802.3', '802.1Q VLAN', 'ARP (RFC 826)', 'MTP / AOA v2', 'Apple usbmuxd'],
      failureDomain: 'SecurityError/NetworkError ("Unable to claim interface"), host adb.exe holding interface, ARP cache miss, CRC-32 FCS mismatch',
      remediationPlaybook: 'Execute adb kill-server (Free USB Interface), replug USB port, inspect /proc/net/arp neighbor cache, verify IEEE 802.3 CRC-32 FCS.',
    },
    {
      id: 'm3_fabric',
      order: 3,
      code: 'M3',
      name: 'Converged Mesh & Transport Fabric',
      tagline: '14 parallel routing & L4 datagram/stream protocols',
      description:
        'Routes command & telemetry payloads over whichever L3/L4 path survives firewalls, hotspots, cellular NAT, or USB loopback.',
      mappedOsiLayers: [3, 4],
      mappedTcpIpLayer: 'Internet + Transport',
      mobileBootStages: ['Loopback 127.0.0.1:8765', 'Hotspot AP Subnet (192.168.43.1)', 'Cloud Switchboard Relay'],
      protocolsAndBridges: ['IPv4 RFC 791 / ICMPv4 Echo', 'UDP PSUD (:9880)', 'QUIC v1/v2 (:9881)', 'SCTP Multi-Stream (:9899)', 'DCCP CCID-2/3 (:9898)', 'TCP Hotspot (:9877)', 'Switchboard WSS', 'WebRTC DTLS/SCTP'],
      failureDomain: 'Host bridge offline, closed UDP/TCP ports, routing table unreachable, checksum mismatch',
      remediationPlaybook: 'Race all 14 channels via unifiedTransportMesh, fall back from USB/Loopback to Hotspot :9877, QUIC/SCTP Gateway, or Switchboard WSS.',
    },
    {
      id: 'm4_authority',
      order: 4,
      code: 'M4',
      name: 'Identity, Session & Authority Plane',
      tagline: 'Cryptographic pairing, PSSS session dialogs & mobile MDM privileges',
      description:
        'Binds cryptographic trust (RSA ADB keys, TLS 1.3, AES-256-GCM), multiplexed session checkpoints (PSSS), and OS-level device elevation.',
      mappedOsiLayers: [5, 6],
      mappedTcpIpLayer: 'Transport Security + Application Session',
      mobileBootStages: ['ADB RSA-2048 Prompt Approval', 'Android Device Owner (dpm)', 'Apple Supervised ES256/DDM', 'OAuth 2.0 Operator Session'],
      protocolsAndBridges: ['PSSS Session Mux (OPEN/KEEPALIVE/CHECKPOINT/CLOSE)', 'TLS 1.3 RFC 8446', 'Deflate RLE Envelope', 'ASN.1 DER TLV', 'AES-256-GCM', 'Google OAuth / Knox JWT'],
      failureDomain: 'ADB "unauthorized" USB prompt pending, 401/403 OAuth scope or GCP API disabled, expired session token, TLS cert untrusted',
      remediationPlaybook: 'Unlock phone screen & accept Always Allow RSA fingerprint, enable required GCP API / grant OAuth scopes, renew Host Token.',
    },
    {
      id: 'm5_stream',
      order: 5,
      code: 'M5',
      name: 'Unified System Stream & Autonomous Telemetry',
      tagline: 'Single-pane reactive event bus + Bottom-Up L1->L7 fault triage',
      description:
        'Unifies every tool, console, modal, and hardware probe onto one real-time chronological event stream driving automated remediation.',
      mappedOsiLayers: [1, 2, 3, 4, 5, 6, 7],
      mappedTcpIpLayer: 'Cross-Layer Control & Observability Plane',
      mobileBootStages: ['Plug-and-Fire Attach Automation', 'BootWatcher State Transitions', 'Self-Healing Forensics'],
      protocolsAndBridges: ['unifiedSystemStream', 'Plug-and-Fire Rule Engine', 'Gemini Foreman Auto-Heal', 'Imperva Bottom-Up L1->L7 Classifier', 'ECDSA P-256 Audit Receipts'],
      failureDomain: 'Silently dropped errors, fragmented tool output logs, desynchronized TopNav counters',
      remediationPlaybook: 'Inspect [L1–L7] classification in Unified System Stream, auto-resolve transient errors on recovery, and invoke Gemini Foreman playbooks.',
    },
    {
      id: 'm6_orchestration',
      order: 6,
      code: 'M6',
      name: 'Fleet Intent & Compliance Orchestration',
      tagline: 'Zero-touch provisioning, OOBE lifecycle exit & NIST/ADISA compliance',
      description:
        'Translates operator intent into declarative mobile fleet actions across Google, Samsung, Apple, Zebra, Motorola, and compliant wipe audits.',
      mappedOsiLayers: [7],
      mappedTcpIpLayer: 'Application',
      mobileBootStages: ['OOBE Wizard Completion', 'Post-Boot Enterprise Policy Apply', 'End-of-Life ADISA / NIST SP 800-88 Sanitization'],
      protocolsAndBridges: ['Android ZTE & AMAPI', 'Samsung Knox KME/KG', 'Apple ABM / APNs H2 / DDM', 'Microsoft Intune', 'Bulk Staging Runner', 'ADISA Certified Erasure'],
      failureDomain: 'OEM setup wizard lock, policy merge conflict, incomplete erasure verification, malformed JSON/CSV batch',
      remediationPlaybook: 'Verify M4 Enterprise/ZTE API enablement, run sanitized ADB recipe / 6-Tap QR, and sign ADISA/ECDSA staging receipt.',
    },
  ],
};

export const TCP_IP_4_FRAMEWORK_MODEL: FrameworkModelSpec = {
  id: 'tcpip-dod-4',
  name: 'TCP/IP 4-Layer Reference Model (Mobile Mapped)',
  shortCode: 'TCP/IP-4',
  version: 'RFC 1122',
  author: 'IETF / DoD Standard',
  isBuiltIn: true,
  description:
    'Classical 4-layer Internet architecture aligned directly with OSI 7-Layer and PowerStage mobile transports.',
  createdAtIso: '2026-01-01T00:00:00.000Z',
  planes: [
    {
      id: 'tcpip_link',
      order: 1,
      code: 'T1',
      name: 'Network Access (Link & Physical)',
      tagline: 'Combines OSI L1 Physical + L2 Data Link',
      description: 'Physical USB/Wi-Fi/Ethernet signaling plus MAC framing, ARP neighbor lookup, and VLAN tags.',
      mappedOsiLayers: [1, 2],
      mappedTcpIpLayer: 'Link',
      mobileBootStages: ['Fastboot', 'Recovery', 'USB Enumeration'],
      protocolsAndBridges: ['USB-C / WebUSB', 'Ethernet II (LLC/MAC)', 'ARP', 'WebSerial UART'],
      failureDomain: 'Cable/PHY fault or OS USB interface lock',
      remediationPlaybook: 'Verify physical link and claim/free USB interface.',
    },
    {
      id: 'tcpip_internet',
      order: 2,
      code: 'T2',
      name: 'Internet (IP & Routing)',
      tagline: 'Corresponds to OSI L3 Network',
      description: 'Logical IPv4/IPv6 addressing, ICMPv4 Echo diagnostics, and host kernel routing tables.',
      mappedOsiLayers: [3],
      mappedTcpIpLayer: 'Internet',
      mobileBootStages: ['Hotspot Gateway 192.168.43.1', 'Loopback 127.0.0.1'],
      protocolsAndBridges: ['IPv4 (RFC 791)', 'IPv6', 'ICMPv4 (RFC 792)', 'Kernel Routes'],
      failureDomain: 'Subnet mismatch or TTL/routing drop',
      remediationPlaybook: 'Check subnet IP & run ICMP / /api/osi/inspect route audit.',
    },
    {
      id: 'tcpip_transport',
      order: 3,
      code: 'T3',
      name: 'Transport (Host-to-Host)',
      tagline: 'Corresponds to OSI L4 Transport',
      description: 'Reliable streams and datagram multiplexing across TCP, UDP, QUIC, SCTP, and DCCP.',
      mappedOsiLayers: [4],
      mappedTcpIpLayer: 'Transport',
      mobileBootStages: ['Wireless ADB :5555', 'Hotspot TCP :9877', 'Host WS :8765'],
      protocolsAndBridges: ['TCP', 'UDP (:9880)', 'QUIC (:9881)', 'SCTP (:9899)', 'DCCP (:9898)'],
      failureDomain: 'Blocked ports or missing socket listener',
      remediationPlaybook: 'Start Host/Server transport listener and verify RFC checksum.',
    },
    {
      id: 'tcpip_app',
      order: 4,
      code: 'T4',
      name: 'Application (Session + Presentation + App)',
      tagline: 'Combines OSI L5 Session + L6 Presentation + L7 Application',
      description: 'TLS encryption, session multiplexing, DNS resolution, REST APIs, ADB shell, and MDM orchestration.',
      mappedOsiLayers: [5, 6, 7],
      mappedTcpIpLayer: 'Application',
      mobileBootStages: ['OOBE Setup Exit', 'SystemServer / DPM'],
      protocolsAndBridges: ['PSSS Session', 'TLS 1.3 / Deflate / ASN.1', 'DNS', 'HTTP/REST', 'ADB / ZTE / Knox / ABM'],
      failureDomain: 'Auth/OAuth 403, TLS handshake failure, or invalid APDU command',
      remediationPlaybook: 'Verify TLS cert, OAuth scopes, and session token state.',
    },
  ],
};

export const UMCF5_FRAMEWORK_MODEL: FrameworkModelSpec = {
  id: 'powerstage-umcf5',
  name: 'PowerStage UMCF-5 (Real-Time Priority & Rollback Bus)',
  shortCode: 'UMCF-5',
  version: '2.0.0',
  author: 'PowerStage UMCF Spec',
  isBuiltIn: true,
  description:
    '5-Plane transactional control engine (P1 Hardware → P2 Priority Transport → P3 Orchestration → P4 Immutable Rollback State → P5 Intent) with REALTIME/SYNC/BACKGROUND dispatch & correlation tracking.',
  createdAtIso: '2026-12-08T00:00:00.000Z',
  planes: [
    {
      id: 'P1_HARDWARE',
      order: 1,
      code: 'P1',
      name: 'P1_HARDWARE — Silicon, Radios & Sensor Locks',
      tagline: 'Hardware power profiles, RF radios, USB-C PD & physical locks',
      description: 'Manages direct hardware state (radioActive, PERFORMANCE/BALANCED/ECO powerProfile, sensorLocks) and low-level WebUSB/WebSerial/BootROM interfaces.',
      mappedOsiLayers: [1],
      mappedTcpIpLayer: 'Network Access / Physical',
      mobileBootStages: ['Power-Off / EDL', 'Fastboot', 'Recovery', 'Active Radio'],
      protocolsAndBridges: ['WebUSB', 'WebSerial', 'WebHID', 'Acoustic BFSK', 'Optical 6-Tap QR'],
      failureDomain: 'Hardware disconnect, locked sensor, charge-only USB cable',
      remediationPlaybook: 'Release conflicting sensorLocks or USB interface and re-enumerate PHY link.',
    },
    {
      id: 'P2_TRANSPORT',
      order: 2,
      code: 'P2',
      name: 'P2_TRANSPORT — Priority Dispatch & Transport Fabric',
      tagline: 'REALTIME (0) / SYNC (1) / BACKGROUND (2) StreamFrame queue',
      description: 'Priority-weighted bus scheduler routing StreamFrames across UDP, QUIC, SCTP, DCCP, TCP Hotspot, and Switchboard WSS.',
      mappedOsiLayers: [2, 3, 4],
      mappedTcpIpLayer: 'Link + Internet + Transport',
      mobileBootStages: ['Loopback 127.0.0.1', 'Hotspot AP Subnet', 'Cloud Relay'],
      protocolsAndBridges: ['StreamFrame Queue', 'Ethernet II/ARP', 'IPv4/ICMP', 'UDP/QUIC/SCTP/DCCP/TCP'],
      failureDomain: 'Queue congestion, high busLatencyMs, transport checksum or socket error',
      remediationPlaybook: 'Escalate critical control frames to REALTIME priority and failover transport socket.',
    },
    {
      id: 'P3_ORCHESTRATION',
      order: 3,
      code: 'P3',
      name: 'P3_ORCHESTRATION — Protocol Codecs & Tool Pipelines',
      tagline: 'Multi-tool workflows tracked by correlationId',
      description: 'Coordinates ADB commands, Deflate/TLS/PSSS session encapsulation, and OEM SDK bridges (Android ZTE/AMAPI, Knox, Apple ABM).',
      mappedOsiLayers: [5, 6],
      mappedTcpIpLayer: 'Session & Presentation',
      mobileBootStages: ['ADB RSA Auth', 'DPM Device Owner', 'SDK OAuth Bind'],
      protocolsAndBridges: ['PSSS Session Mux', 'TLS 1.3 RFC 8446', 'Deflate RLE', 'ASN.1 DER', 'SDK Gateway'],
      failureDomain: 'Pending correlation transaction stalled or auth/codec failure',
      remediationPlaybook: 'Inspect pendingTransactions & credential scopes, then replay or rollback.',
    },
    {
      id: 'P4_STATE',
      order: 4,
      code: 'P4',
      name: 'P4_STATE — Immutable Ledger & Rollback Recovery',
      tagline: '50-snapshot state history + TelemetrySnapshot health monitor',
      description: 'Maintains atomic state commits, pending transaction completion, per-plane IDLE/ACTIVE/DEGRADED health, and 1-click rollbackToLastStable().',
      mappedOsiLayers: [1, 2, 3, 4, 5, 6, 7],
      mappedTcpIpLayer: 'Observability & State Plane',
      mobileBootStages: ['Atomic Config Commit', 'Forensic Checkpoint', 'Safe Rollback'],
      protocolsAndBridges: ['commitSnapshot()', 'rollbackToLastStable()', 'unifiedSystemStream', 'ECDSA P-256 Receipts'],
      failureDomain: 'DEGRADED plane health or partial multi-tool edit conflict',
      remediationPlaybook: 'Invoke rollbackToLastStable() to restore previous clean UMCFState snapshot.',
    },
    {
      id: 'P5_INTENT',
      order: 5,
      code: 'P5',
      name: 'P5_INTENT — Fleet Intent & Autonomous Policy',
      tagline: 'High-level operator goals & automated remediation',
      description: 'Captures operator directives, fleet provisioning goals, OOBE exit workflows, and compliance enforcement triggers.',
      mappedOsiLayers: [7],
      mappedTcpIpLayer: 'Application',
      mobileBootStages: ['OOBE Setup Complete', 'Enterprise Supervision', 'ADISA Erasure'],
      protocolsAndBridges: ['Android ZTE / AMAPI', 'Knox KME', 'Apple ABM / DDM', 'Gemini Foreman'],
      failureDomain: 'Blocked fleet intent or compliance policy violation',
      remediationPlaybook: 'Check downstream P1–P4 planeHealth before re-dispatching fleet intent.',
    },
  ],
};

export const CROSS_MODEL_ALIGNMENT_MATRIX: CrossModelAlignmentRow[] = [
  {
    ucm6Code: 'M1',
    ucm6Name: 'Silicon, BootStage & Air-Gap',
    osiLayers: 'L1 Physical',
    impervaGroup: 'Media Layer (Lower)',
    tcpIpLayer: 'Network Access',
    mobileControlArtifact: 'USB-C NRZI, UART, BootROM EDL, Acoustic BFSK, 6-Tap QR',
  },
  {
    ucm6Code: 'M2',
    ucm6Name: 'Bus Arbitration & Link Framing',
    osiLayers: 'L2 Data Link (LLC + MAC)',
    impervaGroup: 'Media Layer (Lower)',
    tcpIpLayer: 'Network Access',
    mobileControlArtifact: 'WebUSB interface claim, adb kill-server, Ethernet II FCS, ARP',
  },
  {
    ucm6Code: 'M3',
    ucm6Name: 'Converged Mesh & Transport',
    osiLayers: 'L3 Network + L4 Transport',
    impervaGroup: 'Media Layer (Lower)',
    tcpIpLayer: 'Internet + Transport',
    mobileControlArtifact: 'IPv4/ICMP, UDP, QUIC v1/v2, SCTP, DCCP, Hotspot TCP, WSS',
  },
  {
    ucm6Code: 'M4',
    ucm6Name: 'Identity, Session & Authority',
    osiLayers: 'L5 Session + L6 Presentation',
    impervaGroup: 'Host Layer (Upper)',
    tcpIpLayer: 'Application (Crypto/Session)',
    mobileControlArtifact: 'PSSS Checkpoints, TLS 1.3, Deflate RLE, ASN.1 DER, ADB RSA, OAuth',
  },
  {
    ucm6Code: 'M5',
    ucm6Name: 'Unified Stream & Auto-Triage',
    osiLayers: 'Cross-Layer L1–L7 Bus',
    impervaGroup: 'Bottom-Up L1→L7 Triage',
    tcpIpLayer: 'Control & Telemetry Loop',
    mobileControlArtifact: 'unifiedSystemStream, Plug-and-Fire Rules, Gemini Foreman Heal',
  },
  {
    ucm6Code: 'M6',
    ucm6Name: 'Fleet Intent & Compliance',
    osiLayers: 'L7 Application',
    impervaGroup: 'Host Layer (Upper)',
    tcpIpLayer: 'Application',
    mobileControlArtifact: 'Android ZTE/AMAPI, Samsung Knox, Apple ABM/DDM, OOBE, ADISA',
  },
];

const CUSTOM_MODELS_KEY = 'powerstage_custom_framework_models_v1';
const ACTIVE_MODEL_ID_KEY = 'powerstage_active_framework_model_id_v1';

export function getBuiltInFrameworkModels(): FrameworkModelSpec[] {
  return [UCM6_FRAMEWORK_MODEL, UMCF5_FRAMEWORK_MODEL, TCP_IP_4_FRAMEWORK_MODEL];
}

export function loadCustomFrameworkModels(): FrameworkModelSpec[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(CUSTOM_MODELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FrameworkModelSpec[]) : [];
  } catch {
    return [];
  }
}

export function loadFrameworkModels(): FrameworkModelSpec[] {
  return [...getBuiltInFrameworkModels(), ...loadCustomFrameworkModels()];
}

export function getActiveFrameworkModelId(): string {
  try {
    if (typeof localStorage === 'undefined') return UCM6_FRAMEWORK_MODEL.id;
    return localStorage.getItem(ACTIVE_MODEL_ID_KEY) || UCM6_FRAMEWORK_MODEL.id;
  } catch {
    return UCM6_FRAMEWORK_MODEL.id;
  }
}

export function setActiveFrameworkModelId(modelId: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVE_MODEL_ID_KEY, modelId);
    }
  } catch {
    // ignore storage errors
  }
}

export function getActiveFrameworkModel(): FrameworkModelSpec {
  const activeId = getActiveFrameworkModelId();
  const all = loadFrameworkModels();
  return all.find((m) => m.id === activeId) || UCM6_FRAMEWORK_MODEL;
}

export function createCustomFrameworkModel(input: {
  name: string;
  shortCode: string;
  description: string;
  author?: string;
  planes: Array<{
    code: string;
    name: string;
    tagline?: string;
    description?: string;
    mappedOsiLayers: OsiLayerNum[];
    mappedTcpIpLayer?: string;
    protocolsAndBridges?: string[];
    mobileBootStages?: string[];
    failureDomain?: string;
    remediationPlaybook?: string;
  }>;
}): FrameworkModelSpec {
  const cleanCode = (input.shortCode || 'CFM').trim().toUpperCase().slice(0, 16) || 'CFM';
  const id = `custom_${cleanCode.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
  const normalizedPlanes: FrameworkPlaneSpec[] = (input.planes.length > 0 ? input.planes : UCM6_FRAMEWORK_MODEL.planes).map(
    (p, idx) => ({
      id: `${id}_p${idx + 1}`,
      order: idx + 1,
      code: (p.code || `P${idx + 1}`).trim().toUpperCase().slice(0, 8),
      name: (p.name || `Plane ${idx + 1}`).trim(),
      tagline: (p.tagline || `Custom Plane mapped to OSI ${p.mappedOsiLayers.map((n) => `L${n}`).join('/')}`).trim(),
      description: (p.description || 'User-defined control plane aligned to PowerStage runtime stream.').trim(),
      mappedOsiLayers:
        p.mappedOsiLayers && p.mappedOsiLayers.length > 0
          ? Array.from(new Set(p.mappedOsiLayers)).sort((a, b) => a - b)
          : [7],
      mappedTcpIpLayer: (p.mappedTcpIpLayer || 'Application').trim(),
      mobileBootStages: p.mobileBootStages && p.mobileBootStages.length > 0 ? p.mobileBootStages : ['SystemServer'],
      protocolsAndBridges:
        p.protocolsAndBridges && p.protocolsAndBridges.length > 0 ? p.protocolsAndBridges : ['PowerStage Stream'],
      failureDomain: (p.failureDomain || 'Plane telemetry fault').trim(),
      remediationPlaybook: (p.remediationPlaybook || 'Inspect Unified System Stream for remediation hints.').trim(),
    })
  );

  return {
    id,
    name: input.name.trim() || 'Custom Control Framework Model',
    shortCode: cleanCode,
    version: '1.0.0',
    author: (input.author || 'Operator').trim(),
    isBuiltIn: false,
    description:
      input.description.trim() ||
      'Operator-defined layered control model cross-mapped to OSI 7-Layer & Unified System Stream.',
    planes: normalizedPlanes,
    createdAtIso: new Date().toISOString(),
  };
}

export function saveCustomFrameworkModel(model: FrameworkModelSpec): FrameworkModelSpec[] {
  const existing = loadCustomFrameworkModels().filter((m) => m.id !== model.id);
  const next = [model, ...existing];
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_MODELS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function deleteCustomFrameworkModel(modelId: string): FrameworkModelSpec[] {
  const next = loadCustomFrameworkModels().filter((m) => m.id !== modelId);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CUSTOM_MODELS_KEY, JSON.stringify(next));
      if (getActiveFrameworkModelId() === modelId) {
        setActiveFrameworkModelId(UCM6_FRAMEWORK_MODEL.id);
      }
    }
  } catch {
    // ignore
  }
  return next;
}

export function classifyStreamEventToFrameworkPlane(
  event: Pick<SystemStreamEvent, 'osiLayer' | 'plane' | 'sourceTool' | 'output' | 'action'>,
  model: FrameworkModelSpec = UCM6_FRAMEWORK_MODEL
): FrameworkPlaneSpec {
  const planes = model.planes;
  const fallback = planes[planes.length - 1] || UCM6_FRAMEWORK_MODEL.planes[5];

  if (model.id === UCM6_FRAMEWORK_MODEL.id) {
    const lower = `${event.sourceTool} ${event.action} ${event.output}`.toLowerCase();
    if (
      event.plane === 'foreman' ||
      lower.includes('unified stream') ||
      lower.includes('plug-and-fire') ||
      lower.includes('foreman') ||
      lower.includes('bootwatcher')
    ) {
      return planes.find((p) => p.id === 'm5_stream') || fallback;
    }
    if (event.osiLayer === 1) return planes.find((p) => p.id === 'm1_substrate') || fallback;
    if (event.osiLayer === 2) return planes.find((p) => p.id === 'm2_arbitration') || fallback;
    if (event.osiLayer === 3 || event.osiLayer === 4) return planes.find((p) => p.id === 'm3_fabric') || fallback;
    if (event.osiLayer === 5 || event.osiLayer === 6) return planes.find((p) => p.id === 'm4_authority') || fallback;
    return planes.find((p) => p.id === 'm6_orchestration') || fallback;
  }

  const osiMatch = planes.find((p) => p.mappedOsiLayers.includes(event.osiLayer));
  return osiMatch || fallback;
}

export function computeFrameworkCoverageTelemetry(
  events: SystemStreamEvent[],
  model: FrameworkModelSpec = UCM6_FRAMEWORK_MODEL
): FrameworkPlaneRuntimeMetrics[] {
  const counters = new Map<
    string,
    { total: number; ok: number; err: number; lastMsg?: string; lastIso?: string }
  >();
  for (const plane of model.planes) {
    counters.set(plane.id, { total: 0, ok: 0, err: 0 });
  }

  for (const ev of events) {
    const targetPlane = classifyStreamEventToFrameworkPlane(ev, model);
    const entry = counters.get(targetPlane.id);
    if (!entry) continue;
    entry.total += 1;
    if (!ev.ok || ev.level === 'error') {
      entry.err += 1;
    } else if (ev.level === 'success' || ev.level === 'action') {
      entry.ok += 1;
    }
    if (!entry.lastIso) {
      entry.lastIso = ev.timestampIso;
      entry.lastMsg = ev.output || ev.action;
    }
  }

  return model.planes.map((plane) => {
    const stat = counters.get(plane.id) || { total: 0, ok: 0, err: 0 };
    const healthStatus: FrameworkPlaneRuntimeMetrics['healthStatus'] =
      stat.total === 0 ? 'idle' : stat.err > 0 && stat.ok === 0 ? 'degraded' : 'active';
    return {
      planeId: plane.id,
      code: plane.code,
      name: plane.name,
      totalHits: stat.total,
      successHits: stat.ok,
      errorHits: stat.err,
      lastEventSummary: stat.lastMsg,
      lastEventIso: stat.lastIso,
      healthStatus,
    };
  });
}
