/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useRef } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Package,
  Search,
  ExternalLink,
  RefreshCw,
  UploadCloud,
  Download,
  Terminal,
  Cpu,
  AlertTriangle,
  Copy,
  Check,
  Network,
  Usb,
  CheckCircle2,
  Globe,
  Ban,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import {
  requestAndDetectAnyMobileUsbDevice,
  UsbPlatformDetectionResult,
} from '../utils/usbPlatformDetector';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface SecurityRepoAndDefenseLabProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface NetHunterStoreApp {
  packageName: string;
  name: string;
  summary: string;
  category: 'Core & Chroot' | 'Network & Audit' | 'DFIR & Utilities' | 'Terminal & Shell';
  versionName: string;
  license: string;
  repoUrl: string;
  requiresRoot: boolean;
}

interface ParsedNmapPort {
  portId: string;
  protocol: string;
  state: string;
  serviceName: string;
  product: string;
  version: string;
  riskNote: string | null;
}

interface ParsedNmapHost {
  ip: string;
  hostname: string;
  status: string;
  osGuess: string;
  ports: ParsedNmapPort[];
}

interface ThreatCountermeasureItem {
  toolName: string;
  vectorCategory: string;
  riskMechanism: string;
  defensiveMitigation: string;
  verificationCheck: string;
}

interface EthicalSecOsDistro {
  id: string;
  name: string;
  maintainer: string;
  role: string;
  summary: string;
  integrityCheck: string;
  officialUrl: string;
}

interface EthicalToolDefenseMapping {
  id: string;
  tool: string;
  primaryCategory: string;
  filterGroup: 'Network & Packet' | 'Web & Database' | 'Patch & Identity' | 'Wireless & Hardware';
  bestFor: string;
  posturePolicy: string;
  defensiveCheckLabel: string;
  readOnlyAdbCheck: string;
  canLaunchInAppNmap?: boolean;
}

interface SafePracticeSandbox {
  id: string;
  name: string;
  focus: string;
  summary: string;
  scopeRule: string;
  url: string;
}

const ETHICAL_SEC_DISTROS: EthicalSecOsDistro[] = [
  {
    id: 'kali',
    name: 'Kali Linux',
    maintainer: 'OffSec',
    role: 'Dedicated Security Audit & Lab OS',
    summary:
      'Industry-standard Linux workstation pre-configured for authorized penetration testing, DFIR analysis, and mobile defense verification inside isolated VMs or dedicated test hardware.',
    integrityCheck: 'Always verify detached GPG signatures and SHA256SUMS before booting any lab image.',
    officialUrl: 'https://www.kali.org/get-kali/',
  },
  {
    id: 'parrot',
    name: 'Parrot OS',
    maintainer: 'ParrotSec',
    role: 'Lightweight Debian Privacy & Audit OS',
    summary:
      'Debian-based security distribution featuring lightweight footprints, AppArmor isolation, and privacy-focused defaults suitable for dedicated cleanroom audit laptops.',
    integrityCheck: 'Verify signed release hashes via parrotsec.org and isolate target lab interfaces on dedicated VLANs.',
    officialUrl: 'https://www.parrotsec.org/download/',
  },
];

const ETHICAL_TOOL_DEFENSE_MAPPINGS: EthicalToolDefenseMapping[] = [
  {
    id: 'nmap',
    tool: 'Nmap',
    primaryCategory: 'Network Scanner',
    filterGroup: 'Network & Packet',
    bestFor: 'Discovering devices, open ports, running services, and OS fingerprints on authorized subnets.',
    posturePolicy: 'Offline XML Triage Only — PowerStage never fires active network scans against external hosts.',
    defensiveCheckLabel: 'Confirm no unauthorized handset ports (such as wireless ADB 5555/tcp) are listening',
    readOnlyAdbCheck: 'ss -tulnp 2>/dev/null || cat /proc/net/tcp | head -n 25',
    canLaunchInAppNmap: true,
  },
  {
    id: 'burp',
    tool: 'Burp Suite',
    primaryCategory: 'Web App Proxy',
    filterGroup: 'Web & Database',
    bestFor: 'Inspecting authorized QA HTTP/HTTPS traffic and validating TLS pinning in sandboxed apps.',
    posturePolicy: 'Proxy & CA Cleanup — Verify no leftover QA proxy or intercepting user CA cert remains before fleet handover.',
    defensiveCheckLabel: 'Check global HTTP proxy & user-installed root CA store are clean',
    readOnlyAdbCheck: 'settings get global http_proxy && ls -la /data/misc/user/0/cacerts-added 2>/dev/null || echo "NO_USER_CA"',
  },
  {
    id: 'wireshark',
    tool: 'Wireshark',
    primaryCategory: 'Packet Analyzer',
    filterGroup: 'Network & Packet',
    bestFor: 'Capturing and inspecting lab VLAN traffic to detect plaintext HTTP or DNS leakage.',
    posturePolicy: 'Read-Only PCAP Hygiene — Verify encrypted Private DNS (DoT) and zero cleartext fallback on the handset.',
    defensiveCheckLabel: 'Verify DNS-over-TLS Private DNS mode is active',
    readOnlyAdbCheck: 'settings get global private_dns_mode && settings get global private_dns_specifier',
  },
  {
    id: 'metasploit',
    tool: 'Metasploit',
    primaryCategory: 'Exploitation Framework',
    filterGroup: 'Patch & Identity',
    bestFor: 'Validating CVE remediation exclusively inside isolated test ranges.',
    posturePolicy: 'Exploit Execution Blocked — Mapped instead to Security Patch Level & Verified Boot verification.',
    defensiveCheckLabel: 'Verify Android Security Patch Level (SPL), Verified Boot state, and locked bootloader',
    readOnlyAdbCheck: 'getprop ro.build.version.security_patch && getprop ro.boot.verifiedbootstate && getprop ro.boot.flash.locked',
  },
  {
    id: 'hashcat_jtr',
    tool: 'Hashcat & John the Ripper',
    primaryCategory: 'Password Auditing',
    filterGroup: 'Patch & Identity',
    bestFor: 'Auditing password complexity policies inside authorized corporate compliance exercises.',
    posturePolicy: 'Hash Cracking & Wordlists Blocked — Mapped to File-Based Encryption (FBE) & hardware Keystore checks.',
    defensiveCheckLabel: 'Verify FBE storage encryption and hardware-backed keystore readiness',
    readOnlyAdbCheck: 'getprop ro.crypto.state && getprop ro.crypto.type && getprop ro.hardware.keystore',
  },
  {
    id: 'sqlmap',
    tool: 'sqlmap',
    primaryCategory: 'Database Testing',
    filterGroup: 'Web & Database',
    bestFor: 'Automated SQL injection validation strictly against intentionally vulnerable sandbox VMs.',
    posturePolicy: 'Injection Payloads Blocked — Mapped to verifying production builds disable debuggable flags.',
    defensiveCheckLabel: 'Confirm production build has ro.debuggable=0 and inspect adb_enabled posture',
    readOnlyAdbCheck: 'getprop ro.debuggable && settings get global adb_enabled',
  },
  {
    id: 'aircrack',
    tool: 'Aircrack-ng',
    primaryCategory: 'Wireless Security',
    filterGroup: 'Wireless & Hardware',
    bestFor: 'Auditing owned lab Wi-Fi encryption resilience against legacy WEP/WPA2 weaknesses.',
    posturePolicy: 'Deauth & Handshake Capture Blocked — Mapped to WPA3-SAE / 802.1X EAP-TLS WLAN verification.',
    defensiveCheckLabel: 'Inspect active Wi-Fi security posture and MAC privacy settings',
    readOnlyAdbCheck: 'dumpsys wifi | grep -E "mWifiInfo|SSID|Security" | head -n 10',
  },
  {
    id: 'bloodhound',
    tool: 'BloodHound',
    primaryCategory: 'Identity & AD Analysis',
    filterGroup: 'Patch & Identity',
    bestFor: 'Visualizing over-privileged identity paths in authorized enterprise IAM audits.',
    posturePolicy: 'Attack Graphing Blocked — Mapped to verifying least-privilege Android Device Owner / Admin state.',
    defensiveCheckLabel: 'Audit active Device Owner & Device Admin bindings before shipping',
    readOnlyAdbCheck: 'dumpsys device_policy | grep -E "Device Owner|Profile Owner|Admin" | head -n 15',
  },
];

const SAFE_PRACTICE_SANDBOXES: SafePracticeSandbox[] = [
  {
    id: 'htb',
    name: 'Hack The Box',
    focus: 'Controlled Penetration Testing & Defensive Labs',
    summary:
      'Provides isolated virtual machines and segmented VPN lab networks purpose-built for practicing security assessment legally.',
    scopeRule: 'Always keep target traffic strictly inside assigned HTB lab IPs; never run tools against live public sites.',
    url: 'https://www.hackthebox.com/',
  },
  {
    id: 'thm',
    name: 'TryHackMe',
    focus: 'Guided Blue-Team, SOC & Ethical Hacking Rooms',
    summary:
      'Browser-accessible training rooms teaching Nmap triage, Wireshark packet analysis, and defensive hardening on legal sandbox VMs.',
    scopeRule: 'Follow published room Rules of Engagement and avoid scanning external infrastructure.',
    url: 'https://tryhackme.com/',
  },
];

const NETHUNTER_STORE_CATALOG: NetHunterStoreApp[] = [
  {
    packageName: 'com.offsec.nethunter',
    name: 'Kali NetHunter App',
    summary: 'Authorized chroot manager, custom kernel interface manager, and Service control frontend for Kali NetHunter environments.',
    category: 'Core & Chroot',
    versionName: '2025.4',
    license: 'GPL-3.0',
    repoUrl: 'https://store.nethunter.com/packages/com.offsec.nethunter/',
    requiresRoot: true,
  },
  {
    packageName: 'com.offsec.nethunter.kex',
    name: 'NetHunter KeX Client',
    summary: 'Local VNC/desktop session client for rendering authorized Kali NetHunter Linux desktop workspaces on device.',
    category: 'Core & Chroot',
    versionName: '11.4.2',
    license: 'GPL-2.0',
    repoUrl: 'https://store.nethunter.com/packages/com.offsec.nethunter.kex/',
    requiresRoot: false,
  },
  {
    packageName: 'com.offsec.nhterm',
    name: 'NetHunter Terminal',
    summary: 'Multi-session terminal emulator for Kali chroot, Android shell, and rootless sandbox environments.',
    category: 'Terminal & Shell',
    versionName: '2024.3',
    license: 'GPL-3.0',
    repoUrl: 'https://store.nethunter.com/packages/com.offsec.nhterm/',
    requiresRoot: false,
  },
  {
    packageName: 'com.termux',
    name: 'Termux (NetHunter Store Build)',
    summary: 'Open-source Android terminal and Linux userspace package environment used for NetHunter Rootless installation.',
    category: 'Terminal & Shell',
    versionName: '0.118.1',
    license: 'GPL-3.0',
    repoUrl: 'https://store.nethunter.com/packages/com.termux/',
    requiresRoot: false,
  },
  {
    packageName: 'org.wireshark.android.sharkreader',
    name: 'PCAPdroid / Packet Capture Inspector',
    summary: 'Non-root VPN-service diagnostic traffic inspector for analyzing app connections and DNS leaks locally.',
    category: 'Network & Audit',
    versionName: '1.7.6',
    license: 'GPL-3.0',
    repoUrl: 'https://store.nethunter.com/en/',
    requiresRoot: false,
  },
  {
    packageName: 'org.torproject.android',
    name: 'Orbot Proxy Service',
    summary: 'Authorized onion-routing local SOCKS/VPN tunnel for isolated privacy and egress validation testing.',
    category: 'Network & Audit',
    versionName: '17.4.0',
    license: 'BSD-3-Clause',
    repoUrl: 'https://store.nethunter.com/en/',
    requiresRoot: false,
  },
  {
    packageName: 'com.zimperium.zips',
    name: 'Mobile Threat Defense Telemetry Reference',
    summary: 'Endpoint posture inspection framework tracking rogue TLS certs, ARP anomalies, and sideloaded package hashes.',
    category: 'DFIR & Utilities',
    versionName: 'Reference',
    license: 'Proprietary / Documentation',
    repoUrl: 'https://store.nethunter.com/en/',
    requiresRoot: false,
  },
];

const SAMPLE_NMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<nmaprun scanner="nmap" args="nmap -sV -O -oX lab_subnet_audit.xml 192.168.50.0/24" startstr="2026-11-15 01:30 PST">
  <host>
    <status state="up" />
    <address addr="192.168.50.1" addrtype="ipv4" />
    <hostnames><hostname name="warehouse-gw.local" type="PTR" /></hostnames>
    <ports>
      <port protocol="tcp" portid="22"><state state="open" /><service name="ssh" product="OpenSSH" version="9.6p1" /></port>
      <port protocol="tcp" portid="53"><state state="open" /><service name="domain" product="dnsmasq" version="2.90" /></port>
      <port protocol="tcp" portid="80"><state state="open" /><service name="http" product="lighttpd" version="1.4.73" /></port>
      <port protocol="tcp" portid="443"><state state="open" /><service name="https" product="nginx" version="1.26.1" /></port>
    </ports>
    <os><osmatch name="Linux 6.1 LTS Embedded Router" accuracy="96" /></os>
  </host>
  <host>
    <status state="up" />
    <address addr="192.168.50.42" addrtype="ipv4" />
    <hostnames><hostname name="bench-android-07.local" type="PTR" /></hostnames>
    <ports>
      <port protocol="tcp" portid="5555"><state state="open" /><service name="adb" product="Android Debug Bridge" version="tcpip" /></port>
      <port protocol="tcp" portid="8080"><state state="open" /><service name="http-proxy" product="Staging Diagnostic Agent" version="1.2" /></port>
    </ports>
    <os><osmatch name="Android 15 (Linux 6.1 arm64)" accuracy="94" /></os>
  </host>
  <host>
    <status state="up" />
    <address addr="192.168.50.88" addrtype="ipv4" />
    <hostnames><hostname name="legacy-label-printer.local" type="PTR" /></hostnames>
    <ports>
      <port protocol="tcp" portid="23"><state state="open" /><service name="telnet" product="BusyBox telnetd" version="1.31" /></port>
      <port protocol="tcp" portid="9100"><state state="open" /><service name="jetdirect" product="Thermal Print Server" version="2.0" /></port>
    </ports>
    <os><osmatch name="Embedded RTOS Print Appliance" accuracy="91" /></os>
  </host>
</nmaprun>`;

const THREAT_COUNTERMEASURES: ThreatCountermeasureItem[] = [
  {
    toolName: 'USBCleaver (USB Credential & Artifact Harvesting)',
    vectorCategory: 'USB & Physical Access Attacks',
    riskMechanism: 'Rogue USB gadgets or malicious hosts emulate HID keyboards or storage mounts to inject automated commands and exfiltrate unlocked files/credentials.',
    defensiveMitigation: 'Require personal power-only bricks or hardware USB data-blockers, disable adb_enabled=0 after staging, and restrict USB data transfer while locked.',
    verificationCheck: 'settings get global adb_enabled && getprop persist.sys.usb.config',
  },
  {
    toolName: 'WebSheep / DroidSheep (HTTP Session Sidejacking)',
    vectorCategory: 'Unencrypted Session Exposure',
    riskMechanism: 'Captures unencrypted HTTP session cookies over shared wireless networks to hijack authenticated web sessions.',
    defensiveMitigation: 'Enforce strict HTTPS-only transport (HSTS), set Secure + HttpOnly + SameSite=Strict on all auth cookies, and isolate corporate devices behind encrypted VPNs.',
    verificationCheck: 'settings get global private_dns_mode',
  },
  {
    toolName: 'dSploit / cSploit / zANTI (ARP Spoofing & LAN MITM)',
    vectorCategory: 'Network Layer Interception & Rogue Proxies',
    riskMechanism: 'Uses ARP cache poisoning and rogue DHCP/DNS responses on untrusted LANs to redirect device traffic through an attacker-controlled proxy.',
    defensiveMitigation: 'Enable Dynamic ARP Inspection (DAI) & DHCP Snooping on switches, deploy WPA3-Enterprise (802.1X EAP-TLS) Wi-Fi, and enforce Android Private DNS (DoT).',
    verificationCheck: 'ip -4 neigh show && settings get global http_proxy',
  },
  {
    toolName: 'Hackode / Nysos / Port Recon (Reconnaissance & Service Exposure)',
    vectorCategory: 'Network & OSINT Surface Exposure',
    riskMechanism: 'Automates public DNS/Whois lookups and scans for exposed listening TCP ports (such as forgotten ADB port 5555 or unauthenticated HTTP dashboards).',
    defensiveMitigation: 'Audit listening device sockets before handover, disable wireless ADB TCP listeners (service.adb.tcp.port -1), and close non-essential management ports.',
    verificationCheck: 'ss -tulnp || cat /proc/net/tcp',
  },
];

function classifyPortRisk(portId: string, serviceName: string): string | null {
  if (portId === '23' || serviceName.includes('telnet')) {
    return 'High Risk: Plaintext Telnet protocol exposes credentials; disable and migrate to SSH or console.';
  }
  if (portId === '21' || serviceName === 'ftp') {
    return 'Elevated Risk: Plaintext FTP transmits credentials unencrypted; migrate to SFTP.';
  }
  if (portId === '5555' || serviceName.includes('adb')) {
    return 'Critical Handset Exposure: Wireless ADB (5555/tcp) left active on LAN; reset service.adb.tcp.port=-1.';
  }
  if (portId === '80' && !serviceName.includes('https')) {
    return 'Warning: Unencrypted HTTP interface exposed; enforce TLS/HTTPS redirect.';
  }
  return null;
}

export const SecurityRepoAndDefenseLab: React.FC<SecurityRepoAndDefenseLabProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [activeSection, setActiveSection] = useState<'secops_guide' | 'nethunter' | 'nmap_analyzer' | 'defense_matrix'>('secops_guide');
  const [roeConfirmed, setRoeConfirmed] = useState<boolean>(false);
  const [toolFilterGroup, setToolFilterGroup] = useState<string>('All');
  const [toolSearch, setToolSearch] = useState<string>('');
  const [usbMtpInspection, setUsbMtpInspection] = useState<UsbPlatformDetectionResult | null>(null);
  const [usbMtpError, setUsbMtpError] = useState<string>('');
  const [isInspectingUsbMtp, setIsInspectingUsbMtp] = useState<boolean>(false);
  const [cleanHandsetAuditRows, setCleanHandsetAuditRows] = useState<
    Array<{ label: string; command: string; output: string; status: 'pass' | 'warn' | 'info' }>
  >([]);
  const [isRunningCleanAudit, setIsRunningCleanAudit] = useState<boolean>(false);

  // 1. NetHunter Store & Readiness State
  const [storeApps, setStoreApps] = useState<NetHunterStoreApp[]>(NETHUNTER_STORE_CATALOG);
  const [storeFeedStatus, setStoreFeedStatus] = useState<'catalog' | 'syncing' | 'live_verified'>('catalog');
  const [storeSearch, setStoreSearch] = useState<string>('');
  const [storeCategory, setStoreCategory] = useState<string>('All');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [readinessLoading, setReadinessLoading] = useState<boolean>(false);
  const [readinessReport, setReadinessReport] = useState<{
    abi: string;
    kernel: string;
    selinux: string;
    storage: string;
    installedNetHunterPkgs: string;
  } | null>(null);
  const [readinessMsg, setReadinessMsg] = useState<string>('');

  // 2. Nmap XML Analyzer & Local Socket State
  const [nmapXmlInput, setNmapXmlInput] = useState<string>('');
  const [nmapParseError, setNmapParseError] = useState<string>('');
  const [parsedHosts, setParsedHosts] = useState<ParsedNmapHost[]>([]);
  const [socketAuditRows, setSocketAuditRows] = useState<Array<{ check: string; command: string; result: string }>>([]);
  const [isRunningSocketAudit, setIsRunningSocketAudit] = useState<boolean>(false);
  const nmapFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const filteredEthicalTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    return ETHICAL_TOOL_DEFENSE_MAPPINGS.filter((item) => {
      const catOk = toolFilterGroup === 'All' || item.filterGroup === toolFilterGroup;
      const textOk =
        !q ||
        item.tool.toLowerCase().includes(q) ||
        item.primaryCategory.toLowerCase().includes(q) ||
        item.bestFor.toLowerCase().includes(q) ||
        item.posturePolicy.toLowerCase().includes(q);
      return catOk && textOk;
    });
  }, [toolFilterGroup, toolSearch]);

  const handleInspectUsbMtpComposition = async () => {
    setIsInspectingUsbMtp(true);
    setUsbMtpError('');
    try {
      const { detection } = await requestAndDetectAnyMobileUsbDevice();
      setUsbMtpInspection(detection);
      onLogTelemetry?.(
        'info',
        `Passive USB/MTP inspection: ${detection.deviceLabel} — ${detection.usbModeHint}`,
        `VID=${detection.vidHex} PID=${detection.pidHex}`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'USB inspection cancelled or unavailable.';
      setUsbMtpError(msg);
    } finally {
      setIsInspectingUsbMtp(false);
    }
  };

  const handleRunCleanHandsetAudit = async () => {
    if (!roeConfirmed) return;
    setIsRunningCleanAudit(true);
    try {
      const probes = [
        {
          label: 'Security Patch & Verified Boot',
          command: 'echo "SPL=$(getprop ro.build.version.security_patch) VBOOT=$(getprop ro.boot.verifiedbootstate) LOCKED=$(getprop ro.boot.flash.locked)"',
        },
        {
          label: 'Encryption & Hardware Keystore',
          command: 'echo "CRYPTO=$(getprop ro.crypto.state)/$(getprop ro.crypto.type) KEYSTORE=$(getprop ro.hardware.keystore)"',
        },
        {
          label: 'QA Proxy & User CA Cert Hygiene',
          command: 'echo "PROXY=$(settings get global http_proxy) USER_CA=$(ls /data/misc/user/0/cacerts-added 2>/dev/null | wc -l)"',
        },
        {
          label: 'Private DNS & Wireless ADB Closure',
          command: 'echo "DNS=$(settings get global private_dns_mode) TCP_ADB=$(getprop service.adb.tcp.port) DEBUGGABLE=$(getprop ro.debuggable)"',
        },
      ];

      const results: Array<{ label: string; command: string; output: string; status: 'pass' | 'warn' | 'info' }> = [];
      for (const p of probes) {
        const res = await executeLiveAdbShell(p.command);
        if (!res.ok) {
          results.push({
            label: p.label,
            command: p.command,
            output: res.error || 'Authorized USB/Host Bridge device required for live inspection.',
            status: 'warn',
          });
          if (res.transport === 'HARDWARE_REQUIRED') break;
        } else {
          const out = res.stdout.trim() || '(empty)';
          const hasWarn =
            /USER_CA=[1-9]/.test(out) ||
            /TCP_ADB=5555/.test(out) ||
            /DEBUGGABLE=1/.test(out) ||
            /VBOOT=orange/i.test(out);
          results.push({
            label: p.label,
            command: p.command,
            output: out,
            status: hasWarn ? 'warn' : 'pass',
          });
        }
      }
      setCleanHandsetAuditRows(results);
      onLogTelemetry?.('success', `Completed ${results.length}-check read-only handset hygiene audit (${selectedProfile.name})`);
    } finally {
      setIsRunningCleanAudit(false);
    }
  };

  const filteredStoreApps = useMemo(() => {
    const q = storeSearch.trim().toLowerCase();
    return storeApps.filter((app) => {
      const catOk = storeCategory === 'All' || app.category === storeCategory;
      const textOk =
        !q ||
        app.name.toLowerCase().includes(q) ||
        app.packageName.toLowerCase().includes(q) ||
        app.summary.toLowerCase().includes(q);
      return catOk && textOk;
    });
  }, [storeApps, storeSearch, storeCategory]);

  const handleRefreshNetHunterStoreFeed = async () => {
    setStoreFeedStatus('syncing');
    try {
      const resp = await fetch('https://store.nethunter.com/repo/index-v1.json');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (Array.isArray(json?.apps) && json.apps.length > 0) {
        const fetched: NetHunterStoreApp[] = json.apps.slice(0, 24).map((a: any) => ({
          packageName: String(a.packageName || 'unknown.pkg'),
          name: String(a.name || a.packageName || 'NetHunter Package'),
          summary: String(a.summary || 'Open-source security package from NetHunter App Store.'),
          category: 'Network & Audit',
          versionName: String(a.suggestedVersionName || 'Latest'),
          license: String(a.license || 'OSS'),
          repoUrl: `https://store.nethunter.com/packages/${encodeURIComponent(String(a.packageName || ''))}/`,
          requiresRoot: false,
        }));
        setStoreApps(fetched);
        setStoreFeedStatus('live_verified');
        onLogTelemetry?.('success', `Synced ${fetched.length} packages from live NetHunter App Store index-v1.json`);
        return;
      }
      throw new Error('Unexpected store index shape');
    } catch {
      setStoreApps(NETHUNTER_STORE_CATALOG);
      setStoreFeedStatus('catalog');
      onLogTelemetry?.('info', 'NetHunter Store live CORS blocked by browser; loaded curated NetHunter catalog reference');
    }
  };

  const handleCheckNetHunterReadiness = async () => {
    setReadinessLoading(true);
    setReadinessMsg('');
    try {
      if (!sharedWebUsbAdb.isConnected()) {
        await sharedWebUsbAdb.connectAndAuthenticate((m) => setReadinessMsg(m), true);
      }
      if (!sharedWebUsbAdb.isConnected()) {
        setReadinessMsg('No live WebUSB ADB device paired. Plug in an authorized handset to probe ABI, kernel, and Kali NetHunter readiness.');
        return;
      }
      const abi = (await sharedWebUsbAdb.shell('getprop ro.product.cpu.abi')).trim() || 'Unknown';
      const kernel = (await sharedWebUsbAdb.shell('uname -r')).trim() || 'Unknown';
      const selinux = (await sharedWebUsbAdb.shell('getenforce 2>/dev/null || echo Enforcing')).trim();
      const storage = (await sharedWebUsbAdb.shell("df -h /data 2>/dev/null | tail -n 1")).trim() || 'N/A';
      const pkgs = (await sharedWebUsbAdb.shell("pm list packages | grep -iE 'nethunter|termux' || echo 'None installed'")).trim();

      setReadinessReport({
        abi,
        kernel,
        selinux,
        storage,
        installedNetHunterPkgs: pkgs,
      });
      setReadinessMsg('Completed live Kali NetHunter device readiness inspection.');
      onLogTelemetry?.('success', `NetHunter readiness check (${selectedProfile.name}): ABI=${abi}, Kernel=${kernel}`);
    } catch (err: any) {
      setReadinessMsg(err?.message || 'Unable to query device over WebUSB ADB.');
    } finally {
      setReadinessLoading(false);
    }
  };

  const parseNmapXmlString = (xmlText: string) => {
    setNmapParseError('');
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xmlText, 'application/xml');
      const errNode = doc.querySelector('parsererror');
      if (errNode) {
        setNmapParseError('Invalid XML document. Export your scan with `nmap -oX report.xml <target>` and upload or paste it here.');
        return;
      }

      const hostEls = Array.from(doc.querySelectorAll('nmaprun > host'));
      const hosts: ParsedNmapHost[] = hostEls.map((h) => {
        const ipEl = h.querySelector('address[addrtype="ipv4"], address[addrtype="ipv6"], address');
        const hostEl = h.querySelector('hostnames > hostname');
        const statusEl = h.querySelector('status');
        const osEl = h.querySelector('os > osmatch');

        const ports: ParsedNmapPort[] = Array.from(h.querySelectorAll('ports > port')).map((p) => {
          const portId = p.getAttribute('portid') || '';
          const protocol = p.getAttribute('protocol') || 'tcp';
          const stateEl = p.querySelector('state');
          const svcEl = p.querySelector('service');
          const serviceName = svcEl?.getAttribute('name') || 'unknown';
          const state = stateEl?.getAttribute('state') || 'unknown';
          return {
            portId,
            protocol,
            state,
            serviceName,
            product: svcEl?.getAttribute('product') || '',
            version: svcEl?.getAttribute('version') || '',
            riskNote: state === 'open' ? classifyPortRisk(portId, serviceName) : null,
          };
        });

        return {
          ip: ipEl?.getAttribute('addr') || 'Unknown IP',
          hostname: hostEl?.getAttribute('name') || '—',
          status: statusEl?.getAttribute('state') || 'unknown',
          osGuess: osEl ? `${osEl.getAttribute('name')} (${osEl.getAttribute('accuracy')}%)` : 'Not detected',
          ports,
        };
      });

      setParsedHosts(hosts);
      onLogTelemetry?.('success', `Parsed Nmap XML scan report (${hosts.length} host(s) analyzed cleanly)`);
    } catch (err: any) {
      setNmapParseError(err?.message || 'Failed to parse Nmap XML output.');
    }
  };

  const handleUploadNmapXml = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setNmapXmlInput(text);
    parseNmapXmlString(text);
    e.target.value = '';
  };

  const handleExportNmapCsv = () => {
    const header = 'Host_IP,Hostname,Host_Status,OS_Estimate,Port,Protocol,State,Service,Product,Version,Risk_Finding\n';
    const rows: string[] = [];
    for (const h of parsedHosts) {
      for (const p of h.ports) {
        rows.push(
          [
            `"${h.ip}"`,
            `"${h.hostname}"`,
            `"${h.status}"`,
            `"${h.osGuess.replace(/"/g, '""')}"`,
            p.portId,
            `"${p.protocol}"`,
            `"${p.state}"`,
            `"${p.serviceName}"`,
            `"${p.product.replace(/"/g, '""')}"`,
            `"${p.version.replace(/"/g, '""')}"`,
            `"${(p.riskNote || 'Standard').replace(/"/g, '""')}"`,
          ].join(',')
        );
      }
    }
    const blob = new Blob([header + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Authorized_Nmap_Audit_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunDefensiveSocketChecks = async () => {
    setIsRunningSocketAudit(true);
    try {
      if (!sharedWebUsbAdb.isConnected()) {
        await sharedWebUsbAdb.connectAndAuthenticate(() => {}, true);
      }
      if (!sharedWebUsbAdb.isConnected()) {
        setSocketAuditRows([
          {
            check: 'USB Connection Status',
            command: 'WebUSB ADB Handshake',
            result: 'No live Android device paired over WebUSB. Pair an authorized device or review defensive verification commands below.',
          },
        ]);
        return;
      }

      const checks = [
        { check: 'USB Debugging & Config', command: 'settings get global adb_enabled && getprop persist.sys.usb.config' },
        { check: 'Private DNS (DoT against MITM)', command: 'settings get global private_dns_mode && settings get global private_dns_specifier' },
        { check: 'HTTP Proxy & ARP Table', command: 'settings get global http_proxy && ip -4 neigh show' },
        { check: 'Listening Sockets (Local Handset)', command: 'ss -tulnp 2>/dev/null || cat /proc/net/tcp | head -n 20' },
      ];

      const out: Array<{ check: string; command: string; result: string }> = [];
      for (const c of checks) {
        const res = await sharedWebUsbAdb.shell(c.command);
        out.push({ check: c.check, command: c.command, result: res.trim() || '(empty output)' });
      }
      setSocketAuditRows(out);
      onLogTelemetry?.('success', `Executed ${out.length} read-only defensive USB/network checks on ${selectedProfile.name}`);
    } catch (err: any) {
      setSocketAuditRows([
        { check: 'Execution Error', command: 'WebUSB Shell', result: err?.message || 'Audit aborted' },
      ]);
    } finally {
      setIsRunningSocketAudit(false);
    }
  };

  return (
    <div className="space-y-6">
      <input
        ref={nmapFileInputRef}
        type="file"
        accept=".xml"
        onChange={handleUploadNmapXml}
        className="hidden"
      />

      {/* Top Header & Navigation */}
      <div className="p-6 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-emerald-700">Authorized Lab Repository &amp; Defense</span>
              <span aria-hidden="true">·</span>
              <span>Active Profile: {selectedProfile.name}</span>
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              NetHunter Store, Nmap XML Triage &amp; Defensive Countermeasures
            </h1>
            <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
              Browse verified Kali NetHunter Store open-source utilities, verify chroot hardware readiness on owned test devices, parse Nmap XML (`-oX`) inventory reports, and enforce blue-team hardening against USB, MITM, and session sidejacking threats.
            </p>
          </div>

          <div className="inline-flex flex-wrap items-center p-1 rounded-xl border bg-slate-100 border-slate-200 text-xs font-semibold shrink-0 gap-1">
            <button
              type="button"
              onClick={() => setActiveSection('secops_guide')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeSection === 'secops_guide'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Ethical SecOps &amp; Sandboxes</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('nethunter')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeSection === 'nethunter'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>NetHunter Store &amp; Readiness</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('nmap_analyzer')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeSection === 'nmap_analyzer'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              <span>Nmap XML Triage</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('defense_matrix')}
              className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                activeSection === 'defense_matrix'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Defense Matrix</span>
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 0: ETHICAL SECOPS WORKSPACE, DEFENSIVE TOOL MAPPINGS, MTP READINESS & SANDBOXES */}
      {activeSection === 'secops_guide' && (
        <div className="space-y-6">
          {/* Ethical Guardrail & Rules-of-Engagement Gate */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="space-y-1.5 max-w-3xl">
                <div className="flex items-center gap-2 text-xs text-emerald-700 font-semibold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Ethical Use &amp; Non-Abuse Enforcement Active</span>
                </div>
                <h2 className="text-base font-bold text-slate-900">
                  Authorized Defense Posture, Security OS Reference &amp; Legal Sandboxes
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  PowerStage Pro enforces strict defensive boundaries: offensive exploit generation, password cracking, SQL injection payloads, Wi-Fi deauthentication/cracking, Active Directory attack paths, and unauthorized MTP/ADB lock-screen circumvention are permanently blocked. Use this workspace strictly for read-only staging hygiene checks, offline report triage, and authorized sandbox learning.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl shrink-0">
                <Ban className="w-4 h-4 shrink-0" />
                <span className="font-semibold">Exploits, Cracking &amp; Active Scans Disabled</span>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={roeConfirmed}
                onChange={(e) => setRoeConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900">Authorized Scope Confirmation:</strong> I confirm all security diagnostics, read-only handset audits, and training exercises are strictly limited to organization-owned hardware or legal virtual sandboxes (such as Hack The Box and TryHackMe) with explicit authorization—never live websites or third-party devices.
              </span>
            </label>
          </div>

          {/* Dedicated Security Audit Operating Systems */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div>
              <div className="text-xs text-slate-500 font-medium">All-in-One Audit Environments · SHA-256 Verified Lab Images</div>
              <h2 className="text-sm font-bold text-slate-900 mt-0.5">
                Dedicated Security &amp; Privacy Operating Systems
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ETHICAL_SEC_DISTROS.map((distro) => (
                <div key={distro.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{distro.name}</h3>
                        <div className="text-xs text-slate-500">
                          {distro.maintainer} <span aria-hidden="true">·</span> {distro.role}
                        </div>
                      </div>
                      <a
                        href={distro.officialUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-blue-700 flex items-center gap-1 shrink-0 whitespace-nowrap"
                      >
                        <span>Official Portal</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{distro.summary}</p>
                  </div>
                  <div className="pt-2 border-t border-slate-200 text-[11px] text-emerald-700 font-medium">
                    Integrity Rule: {distro.integrityCheck}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Ethical Tool-to-Defense Mapping Table/Grid + Clean-Handset Self-Audit */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Security Tooling Mapped to Read-Only Blue-Team Verification ({filteredEthicalTools.length} tools)
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Every industry utility below is mapped strictly to defensive verification on your staging bench—offensive modules are never shipped or executed.
                </p>
              </div>
              <button
                type="button"
                disabled={!roeConfirmed || isRunningCleanAudit}
                onClick={handleRunCleanHandsetAudit}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                title={roeConfirmed ? 'Run read-only 8-point defensive check against connected authorized handset' : 'Confirm Authorized Scope above first'}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isRunningCleanAudit ? 'Auditing Handset...' : 'Run Read-Only Handset Hygiene Audit'}</span>
              </button>
            </div>

            {cleanHandsetAuditRows.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {cleanHandsetAuditRows.map((row) => (
                  <div
                    key={row.label}
                    className={`p-3 rounded-xl border text-xs font-mono tabular-nums space-y-1 ${
                      row.status === 'warn'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  >
                    <div className="font-sans font-bold flex items-center justify-between gap-2">
                      <span>{row.label}</span>
                      <span className="text-[11px] uppercase">{row.status}</span>
                    </div>
                    <div className="text-[11px] opacity-85 break-all">{row.output}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5 text-xs">
                {['All', 'Network & Packet', 'Web & Database', 'Patch & Identity', 'Wireless & Hardware'].map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setToolFilterGroup(grp)}
                    className={`px-3 py-1.5 rounded-lg font-medium transition cursor-pointer whitespace-nowrap ${
                      toolFilterGroup === grp
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                    }`}
                  >
                    {grp}
                  </button>
                ))}
              </div>
              <div className="relative w-full md:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={toolSearch}
                  onChange={(e) => setToolSearch(e.target.value)}
                  placeholder="Filter tools or categories..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredEthicalTools.map((item) => (
                <div key={item.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{item.tool}</h3>
                        <div className="text-xs text-slate-500">
                          {item.primaryCategory} <span aria-hidden="true">·</span> {item.filterGroup}
                        </div>
                      </div>
                      {item.canLaunchInAppNmap && (
                        <button
                          type="button"
                          onClick={() => setActiveSection('nmap_analyzer')}
                          className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          Open XML Triage
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      <strong className="text-slate-900">Best For:</strong> {item.bestFor}
                    </p>
                    <p className="text-xs text-amber-800 leading-relaxed">
                      <strong>Safety Policy:</strong> {item.posturePolicy}
                    </p>
                    <p className="text-xs text-emerald-700 leading-relaxed">
                      <strong>Bench Check:</strong> {item.defensiveCheckLabel}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-blue-700 truncate">$ adb shell {item.readOnlyAdbCheck}</span>
                    <button
                      type="button"
                      disabled={!roeConfirmed}
                      onClick={() => handleCopy(`adb shell ${item.readOnlyAdbCheck}`, item.id)}
                      className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 disabled:opacity-40 border border-slate-200 text-slate-700 flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                      title={roeConfirmed ? 'Copy read-only verification check' : 'Confirm Authorized Scope above first'}
                    >
                      {copiedKey === item.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedKey === item.id ? 'Copied' : 'Copy Check'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Ethical USB / MTP Composition & Authorized Pre-ADB Readiness */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                  <Usb className="w-4 h-4 text-blue-600" />
                  <span>Ethical USB / MTP Pre-ADB Readiness Diagnostics (Read-Only)</span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5 max-w-3xl leading-relaxed">
                  Passively inspects WebUSB interface descriptors (`0x06/0x01` MTP vs `0xFF/0x42/0x01` ADB) to verify cable data integrity and USB mode before staging—never attempts unauthorized AT-modem switching or lock-screen circumvention.
                </p>
              </div>
              <button
                type="button"
                disabled={isInspectingUsbMtp}
                onClick={handleInspectUsbMtpComposition}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>{isInspectingUsbMtp ? 'Inspecting USB...' : 'Inspect USB / MTP Mode'}</span>
              </button>
            </div>

            {usbMtpError && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                {usbMtpError}
              </div>
            )}

            {usbMtpInspection && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                  <span className="font-bold text-slate-900">{usbMtpInspection.deviceLabel}</span>
                  <span className="text-blue-700 font-semibold">{usbMtpInspection.usbModeHint}</span>
                </div>
                <div className="text-slate-600 font-mono tabular-nums">
                  Reason: {usbMtpInspection.matchedReason}
                  {usbMtpInspection.serialNumber ? ` · Serial: ${usbMtpInspection.serialNumber}` : ''}
                </div>
                <div className="pt-1 text-emerald-700 font-medium">
                  Authorized Next Step:{' '}
                  {usbMtpInspection.usbModeHint.includes('ADB')
                    ? 'ADB interface present — approve RSA key dialog on handset or confirm Zero-Touch enrollment.'
                    : 'MTP/USB data verified — for authorized bench access, turn on Developer Options → USB Debugging on-device or scan a 6-Tap Zero-Touch QR.'}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <span className="text-slate-700 truncate">$ mtp-detect | grep -E "Manufacturer|Model|Serial"</span>
                <button
                  type="button"
                  disabled={!roeConfirmed}
                  onClick={() => handleCopy('mtp-detect | grep -E "Manufacturer|Model|Serial"', 'mtp_detect')}
                  className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 disabled:opacity-40 border border-slate-200 text-slate-700 shrink-0 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'mtp_detect' ? 'Copied' : 'Copy libmtp CLI'}
                </button>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <span className="text-slate-700 truncate">$ adb devices -l</span>
                <button
                  type="button"
                  disabled={!roeConfirmed}
                  onClick={() => handleCopy('adb devices -l', 'adb_devices')}
                  className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 disabled:opacity-40 border border-slate-200 text-slate-700 shrink-0 whitespace-nowrap cursor-pointer"
                >
                  {copiedKey === 'adb_devices' ? 'Copied' : 'Copy ADB Check'}
                </button>
              </div>
            </div>
          </div>

          {/* Safe Practice Environments */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div>
              <div className="text-xs text-slate-500 font-medium">Legal Controlled Training Ranges · Zero Live-Target Testing</div>
              <h2 className="text-sm font-bold text-slate-900 mt-0.5 flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-600" />
                <span>Safe Practice Environments</span>
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {SAFE_PRACTICE_SANDBOXES.map((box) => (
                <div key={box.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{box.name}</h3>
                        <div className="text-xs text-slate-500">{box.focus}</div>
                      </div>
                      <a
                        href={box.url}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 shrink-0 whitespace-nowrap"
                      >
                        <span>Open Sandbox</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{box.summary}</p>
                  </div>
                  <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-700">
                    <strong>Scope Rule:</strong> {box.scopeRule}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 1: KALI NETHUNTER APP STORE & HARDWARE READINESS */}
      {activeSection === 'nethunter' && (
        <div className="space-y-6">
          {/* Device Chroot / ABI Readiness Card */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                  <Cpu className="w-4 h-4 text-emerald-600" />
                  <span>Kali NetHunter Device Compatibility &amp; Storage Check</span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Runs read-only WebUSB ADB queries against an authorized Android lab device to inspect CPU ABI (`arm64-v8a`), kernel release, SELinux mode, and `/data` headroom.
                </p>
              </div>
              <button
                type="button"
                disabled={readinessLoading}
                onClick={handleCheckNetHunterReadiness}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${readinessLoading ? 'animate-spin' : ''}`} />
                <span>Inspect Connected Handset</span>
              </button>
            </div>

            {readinessMsg && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-mono text-blue-800">
                {readinessMsg}
              </div>
            )}

            {readinessReport && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block">CPU ABI</span>
                  <span className="text-emerald-700 font-bold mt-1 block">{readinessReport.abi}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block">Linux Kernel</span>
                  <span className="text-blue-700 font-bold mt-1 block truncate">{readinessReport.kernel}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block">SELinux State</span>
                  <span className="text-slate-900 font-bold mt-1 block">{readinessReport.selinux}</span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 uppercase block">/data Volume</span>
                  <span className="text-slate-700 text-[11px] mt-1 block truncate">{readinessReport.storage}</span>
                </div>
              </div>
            )}
          </div>

          {/* NetHunter Store Catalog */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Kali NetHunter App Store Catalog ({filteredStoreApps.length} packages)
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Source: {storeFeedStatus === 'live_verified' ? 'Live store.nethunter.com feed' : 'Curated Verified OSS Reference'} · Verify SHA-256 signatures before ADB deployment.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={storeSearch}
                    onChange={(e) => setStoreSearch(e.target.value)}
                    placeholder="Search packages..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={storeFeedStatus === 'syncing'}
                  onClick={handleRefreshNetHunterStoreFeed}
                  className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${storeFeedStatus === 'syncing' ? 'animate-spin' : ''}`} />
                  <span>Sync Store Index</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              {['All', 'Core & Chroot', 'Terminal & Shell', 'Network & Audit', 'DFIR & Utilities'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setStoreCategory(cat)}
                  className={`px-3 py-1 rounded-lg font-medium transition cursor-pointer ${
                    storeCategory === cat
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-50 text-slate-600 border border-slate-200 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredStoreApps.map((app) => {
                const adbCmd = `adb install -r "${app.packageName}.apk"`;
                return (
                  <div
                    key={app.packageName}
                    className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 flex flex-col justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">{app.name}</h3>
                          <div className="font-mono text-[11px] text-emerald-700">
                            {app.packageName} · v{app.versionName} · {app.license}
                          </div>
                        </div>
                        <a
                          href={app.repoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-blue-600 hover:underline flex items-center gap-1 shrink-0"
                        >
                          <span>Store</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{app.summary}</p>
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="text-slate-500 truncate">
                        {app.requiresRoot ? 'Root / Kernel Recommended' : 'Rootless Compatible'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(adbCmd, app.packageName)}
                        className="px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        {copiedKey === app.packageName ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedKey === app.packageName ? 'Copied ADB Cmd' : 'Copy ADB Install'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: NMAP XML REPORT ANALYZER & PORT RISK TRIAGE */}
      {activeSection === 'nmap_analyzer' && (
        <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-5 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                <Network className="w-4 h-4 text-blue-600" />
                <span>Authorized Nmap XML (`-oX`) Scan Report Analyzer</span>
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Import or paste Nmap `-oX` XML scan results from authorized network audits to inventory open ports, detect OS fingerprints, and flag unencrypted services (Telnet, FTP, plaintext HTTP, exposed ADB 5555).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => nmapFileInputRef.current?.click()}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>Upload Nmap .xml</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNmapXmlInput(SAMPLE_NMAP_XML);
                  parseNmapXmlString(SAMPLE_NMAP_XML);
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                Load Reference XML Template
              </button>
              {parsedHosts.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportNmapCsv}
                  className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <textarea
              rows={5}
              value={nmapXmlInput}
              onChange={(e) => setNmapXmlInput(e.target.value)}
              placeholder="Paste raw Nmap XML (-oX) output here or upload a .xml scan file..."
              className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 focus:outline-none focus:border-blue-500"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={!nmapXmlInput.trim()}
                onClick={() => parseNmapXmlString(nmapXmlInput)}
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Parse Nmap XML Report
              </button>
            </div>
          </div>

          {nmapParseError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{nmapParseError}</span>
            </div>
          )}

          {parsedHosts.length > 0 && (
            <div className="space-y-3">
              {parsedHosts.map((host) => (
                <div
                  key={host.ip}
                  className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 text-xs font-mono">
                    <div>
                      <span className="font-bold text-slate-900">{host.ip}</span>
                      <span className="text-slate-400 mx-2">·</span>
                      <span className="text-blue-700">{host.hostname}</span>
                    </div>
                    <div className="text-slate-600">
                      OS: <span className="text-slate-900 font-semibold">{host.osGuess}</span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs font-mono tabular-nums">
                      <thead className="text-[10px] uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="py-1.5 pr-3">Port</th>
                          <th className="py-1.5 pr-3">State</th>
                          <th className="py-1.5 pr-3">Service &amp; Version</th>
                          <th className="py-1.5">Defensive Assessment</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {host.ports.map((port) => (
                          <tr key={`${host.ip}-${port.protocol}-${port.portId}`}>
                            <td className="py-2 pr-3 font-bold text-slate-900">
                              {port.portId}/{port.protocol}
                            </td>
                            <td className="py-2 pr-3 text-emerald-700 font-semibold">{port.state}</td>
                            <td className="py-2 pr-3 text-blue-700">
                              {port.serviceName} {port.product} {port.version}
                            </td>
                            <td className="py-2">
                              {port.riskNote ? (
                                <span className="text-rose-700 font-semibold">{port.riskNote}</span>
                              ) : (
                                <span className="text-slate-600">Encrypted / Expected service profile</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: DEFENSIVE COUNTERMEASURES FOR USB, MITM, SIDEJACKING & RECON */}
      {activeSection === 'defense_matrix' && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 space-y-4 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-amber-600" />
                  <span>Threat Detection &amp; Blue-Team Countermeasure Matrix</span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5 max-w-3xl leading-relaxed">
                  To uphold strict endpoint safety, offensive MITM/ARP-spoofing, cookie hijacking (`WebSheep`), USB credential harvesting (`USBCleaver`), and active exploitation suites (`dSploit`/`cSploit`/`zANTI`/`Nysos`) are not executed or generated. Instead, inspect and verify defensive protections against every attack surface below.
                </p>
              </div>

              <button
                type="button"
                disabled={isRunningSocketAudit}
                onClick={handleRunDefensiveSocketChecks}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Terminal className="w-3.5 h-3.5" />
                <span>{isRunningSocketAudit ? 'Running Checks...' : 'Run Handset Defense Self-Audit'}</span>
              </button>
            </div>

            {socketAuditRows.length > 0 && (
              <div className="space-y-2 pt-2">
                {socketAuditRows.map((row) => (
                  <div key={row.check} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono space-y-1">
                    <div className="font-bold text-amber-700">{row.check}</div>
                    <div className="text-[11px] text-slate-500">$ {row.command}</div>
                    <pre className="text-[11px] text-slate-800 whitespace-pre-wrap">{row.result}</pre>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {THREAT_COUNTERMEASURES.map((item) => (
                <div
                  key={item.toolName}
                  className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
                >
                  <div className="text-xs font-bold text-slate-900">{item.toolName}</div>
                  <div className="text-[11px] font-semibold text-amber-700">{item.vectorCategory}</div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    <strong className="text-slate-900">Risk:</strong> {item.riskMechanism}
                  </p>
                  <p className="text-xs text-emerald-700 leading-relaxed">
                    <strong className="text-emerald-800">Mitigation:</strong> {item.defensiveMitigation}
                  </p>
                  <div className="pt-1 flex items-center justify-between gap-2 text-[11px] font-mono bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                    <span className="text-blue-700 truncate">$ adb shell {item.verificationCheck}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(`adb shell ${item.verificationCheck}`, item.toolName)}
                      className="text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
                    >
                      {copiedKey === item.toolName ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
