/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Github,
  Terminal,
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  Download,
  ExternalLink,
  Search,
  FolderOpen,
  FileText,
  Radio,
  Usb,
  Play,
  AlertTriangle,
  KeyRound,
  Network,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';

interface HackersChoiceHubProps {
  selectedProfile: OEMProfile;
  onNavigateTab?: (tab: any) => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface GitHubRepoSummary {
  id: number;
  name: string;
  full_name: string;
  description: string;
  html_url: string;
  stargazers_count: number;
  forks_count: number;
  language: string | null;
  updated_at: string;
  default_branch: string;
  topics?: string[];
}

interface GitHubContentItem {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size: number;
  html_url: string;
}

interface CliRecipe {
  id: string;
  title: string;
  category: 'Network & Sockets' | 'ADB & Device' | 'TLS & Certs' | 'Forensic Integrity';
  command: string;
  description: string;
}

const FALLBACK_THC_REPOS: GitHubRepoSummary[] = [
  {
    id: 1,
    name: 'gsocket',
    full_name: 'hackerschoice/gsocket',
    description: 'Connect across NAT & restrictive firewalls via end-to-end encrypted Global Socket (SRP-6 + AES-256 relay). Useful for remote lab ADB & diagnostic tunnels.',
    html_url: 'https://github.com/hackerschoice/gsocket',
    stargazers_count: 3500,
    forks_count: 520,
    language: 'C',
    updated_at: '2026-02-10T00:00:00Z',
    default_branch: 'master',
  },
  {
    id: 2,
    name: 'thc-tips-tricks-hacks-cheat-sheet',
    full_name: 'hackerschoice/thc-tips-tricks-hacks-cheat-sheet',
    description: 'Comprehensive Linux, networking, TLS, socket, and terminal diagnostics field reference curated by The Hacker\'s Choice.',
    html_url: 'https://github.com/hackerschoice/thc-tips-tricks-hacks-cheat-sheet',
    stargazers_count: 4200,
    forks_count: 780,
    language: 'Markdown',
    updated_at: '2026-01-18T00:00:00Z',
    default_branch: 'master',
  },
  {
    id: 3,
    name: 'thc-rut',
    full_name: 'hackerschoice/thc-rut',
    description: 'High-speed local network host discovery and ARP/ICMP/DHCP fingerprinting utility for authorized LAN inventory.',
    html_url: 'https://github.com/hackerschoice/thc-rut',
    stargazers_count: 240,
    forks_count: 45,
    language: 'C',
    updated_at: '2025-11-04T00:00:00Z',
    default_branch: 'master',
  },
  {
    id: 4,
    name: 'THC-Archive',
    full_name: 'hackerschoice/THC-Archive',
    description: 'Historical open-source research papers, network utilities, and technical security archives released by THC.',
    html_url: 'https://github.com/hackerschoice/THC-Archive',
    stargazers_count: 680,
    forks_count: 140,
    language: 'C',
    updated_at: '2025-09-22T00:00:00Z',
    default_branch: 'master',
  },
  {
    id: 5,
    name: 'thc-tesla-powerwall2-hack',
    full_name: 'hackerschoice/thc-tesla-powerwall2-hack',
    description: 'Hardware/embedded security research and local gateway analysis notes for Powerwall 2 appliances.',
    html_url: 'https://github.com/hackerschoice/thc-tesla-powerwall2-hack',
    stargazers_count: 290,
    forks_count: 35,
    language: 'Python',
    updated_at: '2025-08-14T00:00:00Z',
    default_branch: 'main',
  },
];

const DIAGNOSTIC_RECIPES: CliRecipe[] = [
  {
    id: 'gs_adb_bridge',
    title: 'Encrypted Remote ADB Server Tunnel (gsocket)',
    category: 'Network & Sockets',
    command: 'gs-netcat -s "<SRP_SECRET>" -l -d 127.0.0.1 -p 5037',
    description: 'Exposes the local ADB multiplexer only over an E2EE SRP-authenticated Global Socket channel to a remote staging engineer.',
  },
  {
    id: 'ss_sockets',
    title: 'Inspect Listening TCP/UDP Sockets Without DNS Delays',
    category: 'Network & Sockets',
    command: 'ss -tulnp || cat /proc/net/tcp',
    description: 'Enumerates bound TCP/UDP endpoints and owning PIDs cleanly on Android or Linux hosts.',
  },
  {
    id: 'adb_port_forward',
    title: 'Verify Active ADB Port Forwards & Connected Interfaces',
    category: 'ADB & Device',
    command: 'adb forward --list && adb devices -l',
    description: 'Audits all active local-to-device TCP/Unix socket forwards and transport capabilities.',
  },
  {
    id: 'tls_cert_inspect',
    title: 'Inspect Live TLS Certificate Chain & SANs (No Browser)',
    category: 'TLS & Certs',
    command: 'echo | openssl s_client -showcerts -servername example.com -connect example.com:443 2>/dev/null | openssl x509 -noout -dates -subject -issuer',
    description: 'Checks server certificate validity dates, issuer chain, and TLS handshake directly from terminal.',
  },
  {
    id: 'dd_sha256_tee',
    title: 'Single-Pass Forensic Block Read + On-The-Fly SHA-256',
    category: 'Forensic Integrity',
    command: 'dd if=/dev/block/by-name/boot bs=1M status=progress | tee >(sha256sum > boot.img.sha256) > boot.img',
    description: 'Computes the SHA-256 digest simultaneously during partition streaming without re-reading disk blocks.',
  },
  {
    id: 'proc_cmdline_audit',
    title: 'DFIR Process argv vs comm Consistency Audit',
    category: 'Forensic Integrity',
    command: 'for p in /proc/[0-9]*; do printf "%s\\t%s\\t%s\\n" "${p##*/}" "$(cat "$p/comm" 2>/dev/null)" "$(tr "\\0" " " < "$p/cmdline" 2>/dev/null)"; done | head -n 40',
    description: 'Compares kernel thread names (/proc/pid/comm) against user-space cmdline strings during live incident response.',
  },
  {
    id: 'ip_neigh_arp',
    title: 'Fast Local Subnet Neighbor & ARP Cache Inspection',
    category: 'Network & Sockets',
    command: 'ip -4 neigh show && ip -6 neigh show',
    description: 'Reads kernel ARP/NDP neighbor tables to discover active devices on the warehouse staging VLAN.',
  },
];

function generateWebCryptoSrpSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeGithubBase64Utf8(b64: string): string {
  try {
    const clean = b64.replace(/\s+/g, '');
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return 'Unable to decode Base64 README payload.';
  }
}

export const HackersChoiceHub: React.FC<HackersChoiceHubProps> = ({
  selectedProfile,
  onNavigateTab,
  onLogTelemetry,
}) => {
  const [subTab, setSubTab] = useState<'repos' | 'gsocket_relay' | 'cli_sheet' | 'live_audit'>('repos');

  // GitHub live repo explorer state
  const [repos, setRepos] = useState<GitHubRepoSummary[]>(FALLBACK_THC_REPOS);
  const [repoSource, setRepoSource] = useState<'loading' | 'live_api' | 'cached_fallback'>('loading');
  const [repoFilter, setRepoFilter] = useState<string>('');
  const [selectedRepoName, setSelectedRepoName] = useState<string>('gsocket');
  const [repoReadme, setRepoReadme] = useState<string>('');
  const [repoContents, setRepoContents] = useState<GitHubContentItem[]>([]);
  const [loadingRepoDetail, setLoadingRepoDetail] = useState<boolean>(false);

  // gsocket authorized relay builder state
  const [srpSecret, setSrpSecret] = useState<string>(() => generateWebCryptoSrpSecret());
  const [relayTarget, setRelayTarget] = useState<'adb_host' | 'adb_tcp' | 'scrcpy' | 'ssh_sftp'>('adb_host');
  const [localListenPort, setLocalListenPort] = useState<string>('15037');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // CLI Sheet state
  const [cliFilter, setCliFilter] = useState<string>('');
  const [cliCategory, setCliCategory] = useState<string>('All');

  // Live USB Defensive Audit state
  const [auditRunning, setAuditRunning] = useState<boolean>(false);
  const [auditOutput, setAuditOutput] = useState<Array<{ title: string; command: string; output: string }>>([]);
  const [auditError, setAuditError] = useState<string>('');

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const fetchOrgRepos = async () => {
    setRepoSource('loading');
    try {
      const resp = await fetch('https://api.github.com/orgs/hackerschoice/repos?sort=stars&per_page=30', {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!resp.ok) throw new Error(`GitHub API ${resp.status}`);
      const data = await resp.json();
      if (Array.isArray(data) && data.length > 0) {
        setRepos(data);
        setRepoSource('live_api');
        if (!data.some((r: GitHubRepoSummary) => r.name === selectedRepoName)) {
          setSelectedRepoName(data[0].name);
        }
        onLogTelemetry?.('success', `Synced ${data.length} repositories from github.com/hackerschoice`);
        return;
      }
      throw new Error('Empty repository list');
    } catch {
      setRepos(FALLBACK_THC_REPOS);
      setRepoSource('cached_fallback');
    }
  };

  const fetchRepoDetails = async (repoName: string) => {
    setLoadingRepoDetail(true);
    setRepoReadme('');
    setRepoContents([]);
    try {
      const [readmeRes, contentsRes] = await Promise.allSettled([
        fetch(`https://api.github.com/repos/hackerschoice/${encodeURIComponent(repoName)}/readme`, {
          headers: { Accept: 'application/vnd.github+json' },
        }),
        fetch(`https://api.github.com/repos/hackerschoice/${encodeURIComponent(repoName)}/contents`, {
          headers: { Accept: 'application/vnd.github+json' },
        }),
      ]);

      if (readmeRes.status === 'fulfilled' && readmeRes.value.ok) {
        const json = await readmeRes.value.json();
        if (json?.content) {
          setRepoReadme(decodeGithubBase64Utf8(json.content).slice(0, 6500));
        }
      } else {
        const meta = repos.find((r) => r.name === repoName);
        setRepoReadme(
          `# ${meta?.full_name || `hackerschoice/${repoName}`}\n\n${meta?.description || 'Open-source repository from The Hacker\'s Choice (github.com/hackerschoice).'}\n\nOpen directly on GitHub for full source files and release tags.`
        );
      }

      if (contentsRes.status === 'fulfilled' && contentsRes.value.ok) {
        const items = await contentsRes.value.json();
        if (Array.isArray(items)) {
          setRepoContents(items.slice(0, 24));
        }
      }
    } finally {
      setLoadingRepoDetail(false);
    }
  };

  useEffect(() => {
    fetchOrgRepos();
  }, []);

  useEffect(() => {
    if (selectedRepoName) {
      fetchRepoDetails(selectedRepoName);
    }
  }, [selectedRepoName]);

  const filteredRepos = useMemo(() => {
    const q = repoFilter.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.language || '').toLowerCase().includes(q)
    );
  }, [repos, repoFilter]);

  const activeRepoMeta = useMemo(
    () => repos.find((r) => r.name === selectedRepoName) || repos[0],
    [repos, selectedRepoName]
  );

  const targetPortMap = {
    adb_host: { port: '5037', label: 'ADB Multiplexer Server (127.0.0.1:5037)' },
    adb_tcp: { port: '5555', label: 'Wireless ADB Daemon (127.0.0.1:5555)' },
    scrcpy: { port: '27183', label: 'Scrcpy Video Stream (127.0.0.1:27183)' },
    ssh_sftp: { port: '22', label: 'Lab Workstation SSH/SFTP (127.0.0.1:22)' },
  }[relayTarget];

  const listenerCmd = `gs-netcat -s "${srpSecret}" -l -d 127.0.0.1 -p ${targetPortMap.port}`;
  const clientCmd = `gs-netcat -s "${srpSecret}" -p ${localListenPort || '15037'}`;
  const adbFollowCmd =
    relayTarget === 'adb_host'
      ? `ADB_SERVER_SOCKET=tcp:127.0.0.1:${localListenPort || '15037'} adb devices -l`
      : relayTarget === 'adb_tcp'
      ? `adb connect 127.0.0.1:${localListenPort || '15037'}`
      : `# Connect client to 127.0.0.1:${localListenPort || '15037'}`;

  const handleDownloadRelayScript = () => {
    const script = `#!/usr/bin/env bash
# Authorized Remote Staging & DFIR Tunnel (hackerschoice/gsocket)
# Target Profile: ${selectedProfile.name}
# Transport: SRP-6 + AES-256 End-to-End Encrypted Relay
set -euo pipefail

GS_SECRET="${srpSecret}"
TARGET_PORT="${targetPortMap.port}"
LOCAL_PORT="${localListenPort || '15037'}"

echo "1) On Warehouse Bench Host (connected to USB device):"
echo "   gs-netcat -s \\"$GS_SECRET\\" -l -d 127.0.0.1 -p $TARGET_PORT"
echo ""
echo "2) On Remote Support / DFIR Workstation:"
echo "   gs-netcat -s \\"$GS_SECRET\\" -p $LOCAL_PORT"
echo "   ${adbFollowCmd}"
`;
    const blob = new Blob([script], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gsocket_adb_relay_${selectedProfile.id}.sh`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported gsocket E2EE relay script for ${selectedProfile.name}`);
  };

  const filteredRecipes = useMemo(() => {
    const q = cliFilter.trim().toLowerCase();
    return DIAGNOSTIC_RECIPES.filter((item) => {
      const catOk = cliCategory === 'All' || item.category === cliCategory;
      const textOk =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.command.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      return catOk && textOk;
    });
  }, [cliFilter, cliCategory]);

  const handleRunLiveUsbAudit = async () => {
    setAuditError('');
    setAuditRunning(true);
    try {
      if (!sharedWebUsbAdb.isConnected()) {
        await sharedWebUsbAdb.connectAndAuthenticate((msg) => onLogTelemetry?.('info', msg));
      }
      const checks = [
        {
          title: 'Active Network Sockets (ss / /proc/net/tcp)',
          command: 'ss -tuln 2>/dev/null || cat /proc/net/tcp | head -n 25',
        },
        {
          title: 'Local VLAN Neighbor & ARP Table',
          command: 'ip neigh show | head -n 25',
        },
        {
          title: 'Temporary Directory Binary Staging Check (/data/local/tmp)',
          command: 'ls -la /data/local/tmp',
        },
        {
          title: 'Process Table Snapshot',
          command: 'ps -A -o PID,USER,NAME,ARGS 2>/dev/null | head -n 30 || ps | head -n 30',
        },
      ];
      const results: Array<{ title: string; command: string; output: string }> = [];
      for (const chk of checks) {
        const out = await sharedWebUsbAdb.shell(chk.command);
        results.push({ title: chk.title, command: chk.command, output: out.trim() || '(no output)' });
      }
      setAuditOutput(results);
      onLogTelemetry?.('success', `Completed read-only WebUSB socket & process integrity audit on ${selectedProfile.name}`);
    } catch (err: any) {
      setAuditError(err?.message || 'Could not pair WebUSB ADB device for live audit.');
    } finally {
      setAuditRunning(false);
    }
  };

  const adbConnected = sharedWebUsbAdb.isConnected();

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="p-5 rounded-2xl border flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white border-slate-200 text-slate-900 shadow-sm">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
            <Github className="w-4 h-4 text-emerald-600" />
            <span className="text-emerald-700 font-semibold">github.com/hackerschoice</span>
            <span aria-hidden="true">·</span>
            <span>gsocket E2EE Relay</span>
            <span aria-hidden="true">·</span>
            <span>CLI Diagnostics &amp; Live Audit</span>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            The Hacker&apos;s Choice (THC) Open-Source Integration Hub
          </h1>
          <p className="text-xs max-w-3xl text-slate-600">
            Live repository explorer for <code className="text-blue-700 font-mono">hackerschoice</code> on GitHub, authorized <code className="text-emerald-700 font-mono">gsocket</code> SRP-6 end-to-end encrypted remote ADB relays, and defensive endpoint socket diagnostics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="https://github.com/hackerschoice"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5 text-blue-600" />
            <span>Open github.com/hackerschoice</span>
          </a>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('unified-adb')}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>ADB &amp; Shell Hub</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-slate-100 border border-slate-200 w-fit">
        {[
          { id: 'repos', label: 'GitHub Repo & README Browser', icon: Github },
          { id: 'gsocket_relay', label: 'gsocket Remote ADB Tunnel', icon: Radio },
          { id: 'cli_sheet', label: 'THC Diagnostic Reference', icon: Terminal },
          { id: 'live_audit', label: 'Live USB Socket & Proc Audit', icon: ShieldCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id as any)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: LIVE GITHUB ORG & README EXPLORER */}
      {subTab === 'repos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Repo List Rail */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs font-mono">
              <span className="text-slate-800 font-bold">
                Repositories ({filteredRepos.length})
              </span>
              <div className="flex items-center gap-2">
                <span className={repoSource === 'live_api' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                  {repoSource === 'loading'
                    ? 'Syncing...'
                    : repoSource === 'live_api'
                    ? 'Live GitHub API'
                    : 'Offline Catalog'}
                </span>
                <button
                  type="button"
                  onClick={fetchOrgRepos}
                  className="p-1 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 cursor-pointer"
                  title="Refresh GitHub org repos"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${repoSource === 'loading' ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={repoFilter}
                onChange={(e) => setRepoFilter(e.target.value)}
                placeholder="Filter hackerschoice repositories..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {filteredRepos.map((repo) => {
                const isSelected = repo.name === selectedRepoName;
                return (
                  <button
                    key={repo.id}
                    type="button"
                    onClick={() => setSelectedRepoName(repo.name)}
                    className={`w-full text-left p-3 rounded-xl border transition cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-emerald-50 border-emerald-400'
                        : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900 truncate">
                        {repo.name}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                        {repo.stargazers_count.toLocaleString()} stars · {repo.language || 'Docs'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed">
                      {repo.description || 'No repository description provided.'}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Pane: File Tree & README Preview */}
          <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white shadow-sm p-4 space-y-4">
            {activeRepoMeta && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-bold font-mono text-slate-900">
                    {activeRepoMeta.full_name}
                  </h2>
                  <div className="text-xs font-mono text-slate-500 tabular-nums mt-0.5">
                    {activeRepoMeta.stargazers_count.toLocaleString()} stars · {activeRepoMeta.forks_count.toLocaleString()} forks · branch {activeRepoMeta.default_branch}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(`git clone https://github.com/${activeRepoMeta.full_name}.git`, 'clone')}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-mono text-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'clone' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === 'clone' ? 'Copied Clone URL' : 'Copy git clone'}</span>
                  </button>
                  <a
                    href={activeRepoMeta.html_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>GitHub</span>
                  </a>
                </div>
              </div>
            )}

            {/* Root Files */}
            {repoContents.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono text-slate-600 flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5 text-amber-600" />
                  <span>Repository Root Entries ({repoContents.length})</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {repoContents.map((entry) => (
                    <a
                      key={entry.path}
                      href={entry.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-md bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[11px] font-mono text-slate-700 flex items-center gap-1.5"
                    >
                      <FileText className="w-3 h-3 text-slate-400" />
                      <span>{entry.name}{entry.type === 'dir' ? '/' : ''}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* README Viewer */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono text-slate-600 flex items-center justify-between">
                <span>README Preview</span>
                {loadingRepoDetail && <span className="text-blue-600">Fetching from GitHub API...</span>}
              </div>
              <pre className="p-4 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[360px] overflow-y-auto">
                {repoReadme || 'Select a repository on the left to inspect its README and source tree.'}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: GSOCKET AUTHORIZED REMOTE ADB RELAY BUILDER */}
      {subTab === 'gsocket_relay' && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Global Socket (<code className="font-mono">gsocket</code>) End-to-End Encrypted Remote ADB Tunnel
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Configure an authorized SRP-6 / AES-256 relay between a warehouse staging workstation and a remote technician without exposing raw ADB ports to the public internet.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadRelayScript}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export .SH Relay Script</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] font-mono text-slate-600 block">
                192-Bit Ephemeral SRP Relay Secret (WebCrypto Random)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={srpSecret}
                  onChange={(e) => setSrpSecret(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-lg bg-white border border-slate-300 font-mono text-xs text-emerald-800"
                />
                <button
                  type="button"
                  onClick={() => setSrpSecret(generateWebCryptoSrpSecret())}
                  className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                  <span>Rotate Secret</span>
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-mono text-slate-600 block">Forward Service</label>
              <select
                value={relayTarget}
                onChange={(e) => setRelayTarget(e.target.value as any)}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 font-mono text-xs text-slate-900"
              >
                <option value="adb_host">ADB Server (:5037)</option>
                <option value="adb_tcp">Wireless ADB (:5555)</option>
                <option value="scrcpy">Scrcpy Stream (:27183)</option>
                <option value="ssh_sftp">Workstation SSH (:22)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-800 font-bold">Step 1: Warehouse Bench Listener ({targetPortMap.label})</span>
                <button
                  type="button"
                  onClick={() => handleCopy(listenerCmd, 'listener')}
                  className="text-blue-700 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'listener' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedId === 'listener' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-white border border-slate-200 text-emerald-800 whitespace-pre-wrap break-all">
                {listenerCmd}
              </pre>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-800 font-bold">Step 2: Remote Engineer Client</span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={localListenPort}
                    onChange={(e) => setLocalListenPort(e.target.value)}
                    aria-label="Local forward port"
                    className="w-16 px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-900 text-center tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopy(`${clientCmd}\n${adbFollowCmd}`, 'client')}
                    className="text-blue-700 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'client' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedId === 'client' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
              <pre className="p-3 rounded-lg bg-white border border-slate-200 text-blue-800 whitespace-pre-wrap break-all">
                {clientCmd}{'\n'}{adbFollowCmd}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CONSTRUCTIVE CLI DIAGNOSTICS REFERENCE */}
      {subTab === 'cli_sheet' && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                THC CLI Network, TLS &amp; DFIR Diagnostic Reference
              </h2>
              <p className="text-xs text-slate-600">
                Curated sysadmin, socket troubleshooting, certificate verification, and single-pass forensic imaging one-liners.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={cliFilter}
                  onChange={(e) => setCliFilter(e.target.value)}
                  placeholder="Search commands..."
                  className="pl-8 pr-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
                />
              </div>
              {['All', 'Network & Sockets', 'ADB & Device', 'TLS & Certs', 'Forensic Integrity'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCliCategory(cat)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                    cliCategory === cat
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900 border border-slate-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            {filteredRecipes.map((rec) => (
              <div key={rec.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-mono text-emerald-700 font-semibold">{rec.category}</span>
                    <h3 className="text-sm font-bold text-slate-900">{rec.title}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(rec.command, rec.id)}
                    className="px-3 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-mono text-slate-700 flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === rec.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === rec.id ? 'Copied' : 'Copy Command'}</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-blue-800 overflow-x-auto">
                  {rec.command}
                </pre>
                <p className="text-xs text-slate-600">{rec.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: LIVE WEBUSB SOCKET & PROCESS INTEGRITY AUDIT */}
      {subTab === 'live_audit' && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Network className="w-4 h-4 text-blue-600" />
                <span>Live WebUSB Read-Only Socket, Neighbor &amp; Binary Audit</span>
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Inspects active sockets (<code className="text-slate-800 font-mono">ss</code> / <code className="text-slate-800 font-mono">/proc/net/tcp</code>), VLAN ARP neighbors, <code className="text-slate-800 font-mono">/data/local/tmp</code> binaries, and process tables over a paired WebUSB ADB connection.
              </p>
            </div>

            <button
              type="button"
              disabled={auditRunning}
              onClick={handleRunLiveUsbAudit}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              {auditRunning ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{adbConnected ? 'Run Live USB Audit' : 'Pair WebUSB & Audit'}</span>
            </button>
          </div>

          {auditError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{auditError}</span>
            </div>
          )}

          {auditOutput.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-2 text-xs text-slate-600">
              <Usb className="w-8 h-8 mx-auto text-slate-400" />
              <div>
                Connect a physical Android device with USB Debugging enabled and click <strong>{adbConnected ? 'Run Live USB Audit' : 'Pair WebUSB & Audit'}</strong> to run read-only endpoint inspection.
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {auditOutput.map((blk, i) => (
                <div key={i} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="font-bold text-emerald-700">{blk.title}</span>
                    <span className="text-slate-500">{blk.command}</span>
                  </div>
                  <pre className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-mono text-slate-800 whitespace-pre-wrap max-h-48 overflow-y-auto">
                    {blk.output}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
