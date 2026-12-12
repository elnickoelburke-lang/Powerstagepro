/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo } from 'react';
import {
  OEMProfile,
  DeviceAdminState,
  DeviceDeveloperState
} from '../types';
import {
  OEM_FIRMWARE_DATABASE,
  StagingAuditWebhookPayload
} from '../data/firmwareApiDatabase';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { getTransportSelection } from '../utils/hardwareAdbBridge';
import { getClientAuthHeaders } from '../utils/authHeaders';
import {
  Search,
  Download,
  ShieldCheck,
  Check,
  Copy,
  Terminal,
  Send,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Database,
  Globe,
  Hash,
  Share2
} from 'lucide-react';

interface FirmwareApiHubViewProps {
  selectedProfile: OEMProfile;
  developerState?: DeviceDeveloperState;
  adminState?: DeviceAdminState;
  isDeviceProvisioned?: boolean;
  stagingLatencyMs?: number | null;
  onNavigateTab?: (tab: any) => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

export const FirmwareApiHubView: React.FC<FirmwareApiHubViewProps> = ({
  selectedProfile,
  developerState,
  adminState,
  isDeviceProvisioned = false,
  stagingLatencyMs = null,
  onLogTelemetry,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedManufacturer, setSelectedManufacturer] = useState<string>('all');
  const [selectedFirmwareId, setSelectedFirmwareId] = useState<string>(OEM_FIRMWARE_DATABASE[0].id);

  const [activeSubTab, setActiveSubTab] = useState<'catalog' | 'hasher' | 'webhook'>('catalog');

  const [hashInput, setHashInput] = useState('');
  const [targetHashType, setTargetHashType] = useState<'boot' | 'recovery'>('boot');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [webhookUrl, setWebhookUrl] = useState('');
  const [technicianName, setTechnicianName] = useState('Bench Operator');
  const [webhookNotes, setWebhookNotes] = useState('Hardware staging & security verification complete.');
  const [isDispatching, setIsDispatching] = useState(false);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [webhookResponse, setWebhookResponse] = useState<{
    status: number;
    statusText: string;
    durationMs: number;
    timestamp: string;
    responseBody: any;
  } | null>(null);

  const copyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const filteredList = useMemo(() => {
    return OEM_FIRMWARE_DATABASE.filter(f => {
      if (selectedManufacturer !== 'all' && f.manufacturer.toLowerCase() !== selectedManufacturer.toLowerCase()) {
        return false;
      }
      if (!searchTerm) return true;
      const q = searchTerm.toLowerCase();
      return (
        f.marketingName.toLowerCase().includes(q) ||
        f.model.toLowerCase().includes(q) ||
        f.codename.toLowerCase().includes(q) ||
        f.socChipset.toLowerCase().includes(q)
      );
    });
  }, [searchTerm, selectedManufacturer]);

  const selectedFirmware = OEM_FIRMWARE_DATABASE.find(f => f.id === selectedFirmwareId) || OEM_FIRMWARE_DATABASE[0];

  const expectedHash = targetHashType === 'boot' ? selectedFirmware.sha256BootImg : selectedFirmware.sha256RecoveryImg;
  const isHashClean = hashInput.trim().toLowerCase() === expectedHash.toLowerCase();
  const isHashEmpty = !hashInput.trim();

  const liveSerial =
    getTransportSelection().targetSerial ||
    sharedWebUsbAdb.getSessionInfo()?.serialNumber ||
    'UNPAIRED_USB';

  const currentWebhookPayload: StagingAuditWebhookPayload = useMemo(() => {
    return {
      event: 'device_staged',
      timestamp: new Date().toISOString(),
      sourceApp: 'PowerStage Pro Suite',
      device: {
        model: `${selectedProfile.name} (${selectedFirmware.marketingName})`,
        manufacturer: selectedFirmware.manufacturer,
        codename: selectedFirmware.codename,
        serialNumber: liveSerial,
        androidVersion: selectedFirmware.latestAndroidVersion,
        securityPatchLevel: selectedFirmware.securityPatchLevel,
        isProvisioned: isDeviceProvisioned,
        setupDismissLatencyMs: stagingLatencyMs ?? 0,
        adbEnabled: developerState?.isAdbEnabled ?? false,
        bootloaderUnlocked: developerState?.isBootloaderUnlocked ?? false,
        adminDpcActive: adminState?.isActive ?? false,
      },
      technician: {
        operator: technicianName,
        stationId: 'STATION_WEBUSB_01',
        notes: webhookNotes,
      }
    };
  }, [selectedProfile.name, selectedFirmware, liveSerial, isDeviceProvisioned, stagingLatencyMs, developerState, adminState, technicianName, webhookNotes]);

  const handleDispatchWebhook = async () => {
    if (!webhookUrl.trim()) {
      setWebhookError('Enter a live HTTPS webhook endpoint URL before dispatching.');
      return;
    }
    setIsDispatching(true);
    setWebhookError(null);
    setWebhookResponse(null);
    const start = performance.now();

    try {
      const res = await fetch('/api/webhook/dispatch', {
        method: 'POST',
        headers: await getClientAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          webhookUrl: webhookUrl.trim(),
          eventType: 'STAGING_FIRMWARE_AUDIT',
          payload: currentWebhookPayload,
        }),
      });
      const data = await res.json().catch(() => ({}));
      const elapsed = Math.round(data.latencyMs ?? (performance.now() - start));
      if (!res.ok) {
        const errMsg = data.error || `HTTP ${res.status} webhook relay rejection`;
        setWebhookError(errMsg);
        onLogTelemetry?.('warn', `Webhook dispatch failed (${webhookUrl}): ${errMsg}`);
        return;
      }

      setWebhookResponse({
        status: data.statusCode || 200,
        statusText: `${data.statusCode || 200} ${data.ok ? 'OK' : 'UPSTREAM_ERROR'}`,
        durationMs: elapsed,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        responseBody: data,
      });
      onLogTelemetry?.('success', `Dispatched live audit webhook to ${webhookUrl}`, `POST ${webhookUrl} -> HTTP ${data.statusCode} (${elapsed}ms)`);
    } catch (err: any) {
      const msg = err?.message || 'Network failure dispatching webhook';
      setWebhookError(msg);
      onLogTelemetry?.('warn', `Webhook dispatch error: ${msg}`);
    } finally {
      setIsDispatching(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Header Banner */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold flex items-center gap-1.5 bg-blue-50 text-[#0071e3] border border-blue-200">
                <Globe className="w-3.5 h-3.5" />
                <span>OEM Firmware &amp; Audit REST API</span>
              </span>
              <span className="px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-slate-100 text-slate-600 border border-slate-200">
                Live SHA-256 &amp; SSRF-Hardened Relay
              </span>
            </div>

            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Firmware Catalog, SHA-256 Hashes &amp; Webhook API
            </h2>
            <p className="text-xs sm:text-sm max-w-2xl leading-relaxed text-slate-600">
              Query factory partition specs for Google Pixel, Samsung Galaxy, Xiaomi, and OnePlus. Verify partition SHA-256 checksums and dispatch real HTTPS audit payloads via <code>/api/webhook/dispatch</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'catalog', label: 'Firmware Directory', icon: Database },
              { id: 'hasher', label: 'SHA-256 Verifier', icon: Hash },
              { id: 'webhook', label: 'Audit Webhook API', icon: Share2 },
            ].map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSubTab(tab.id as any)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
                    activeSubTab === tab.id
                      ? 'bg-[#0071e3] text-white shadow-sm'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* TAB 1: FIRMWARE CATALOG */}
      {activeSubTab === 'catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 p-5 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Target Device Models
                </span>
                <span className="text-xs font-mono font-semibold text-[#0071e3]">
                  {filteredList.length} Models
                </span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filter by model, codename (husky, dm3q, fuxi)..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl text-xs border bg-slate-50 border-slate-200 text-slate-900 focus:outline-none focus:border-[#0071e3]"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {['all', 'Google', 'Samsung', 'Xiaomi', 'OnePlus', 'Motorola'].map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedManufacturer(m)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      selectedManufacturer === m
                        ? 'bg-[#0071e3] text-white font-bold'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {m === 'all' ? 'All OEMs' : m}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {filteredList.map(item => (
                <div
                  key={item.id}
                  onClick={() => setSelectedFirmwareId(item.id)}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    selectedFirmwareId === item.id
                      ? 'bg-blue-50 border-blue-300 ring-1 ring-blue-200'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">{item.marketingName}</h4>
                      <p className="text-[11px] font-mono text-slate-500">
                        Model: {item.model} · <span className="text-[#0071e3] font-semibold">{item.codename}</span>
                      </p>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded font-mono font-semibold bg-white border border-slate-200 text-slate-700">
                      {item.manufacturer}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[10px]">
                    <span className="px-2 py-0.5 rounded bg-white text-slate-600 border border-slate-200">
                      {item.partitionLayout}
                    </span>
                    <span className="font-mono text-emerald-700 font-medium">
                      SPL: {item.securityPatchLevel}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 p-6 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-xl font-bold text-slate-900">{selectedFirmware.marketingName}</h3>
                  <span className="px-2 py-0.5 text-xs font-mono font-bold bg-blue-50 text-[#0071e3] border border-blue-200 rounded-md">
                    {selectedFirmware.codename}
                  </span>
                </div>
                <p className="text-xs font-mono mt-0.5 text-slate-500">
                  Chipset: {selectedFirmware.socChipset} · Arch: {selectedFirmware.cpuArch}
                </p>
              </div>

              <a
                href={selectedFirmware.officialFirmwareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Factory ZIP ({selectedFirmware.factoryImageSize})</span>
              </a>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200">
                <span className="block text-[11px] font-semibold text-slate-500">Partition Architecture</span>
                <span className="text-sm font-bold font-mono mt-1 block text-slate-900">{selectedFirmware.partitionLayout}</span>
                <span className="text-[10px] text-[#0071e3] font-mono mt-0.5 block">Boot Scheme: {selectedFirmware.bootPartitionType}</span>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200">
                <span className="block text-[11px] font-semibold text-slate-500">FRP Block Path</span>
                <span className="text-xs font-mono font-bold text-amber-700 mt-1 block truncate">{selectedFirmware.frpPartitionPath}</span>
                <span className="text-[10px] text-slate-500">Factory Reset Protection block offset</span>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200">
                <span className="block text-[11px] font-semibold text-slate-500">Latest Build &amp; OS</span>
                <span className="text-xs font-bold font-mono mt-1 block text-slate-900">{selectedFirmware.latestBuildNumber}</span>
                <span className="text-[10px] text-emerald-700 font-mono">{selectedFirmware.latestAndroidVersion}</span>
              </div>

              <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200">
                <span className="block text-[11px] font-semibold text-slate-500">Official Channel</span>
                <span className="text-xs font-mono mt-1 block truncate text-slate-900">{selectedFirmware.officialFirmwareChannel}</span>
                <span className="text-[10px] text-emerald-700 font-mono">Patch Level: {selectedFirmware.securityPatchLevel}</span>
              </div>
            </div>

            <div className="p-4 rounded-2xl border space-y-2.5 bg-slate-50 border-slate-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold flex items-center gap-1.5 text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Official Cryptographic Checksums (SHA-256)</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTargetHashType('boot');
                    setActiveSubTab('hasher');
                  }}
                  className="text-xs text-[#0071e3] hover:underline flex items-center gap-1 font-medium cursor-pointer"
                >
                  <span>Verify Hash</span>
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>

              <div className="space-y-2 text-xs font-mono">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-0.5">
                    <span>boot.img (Kernel &amp; Ramdisk)</span>
                    <button
                      type="button"
                      onClick={() => copyText(selectedFirmware.sha256BootImg, 'sha_boot')}
                      className="text-[#0071e3] hover:underline flex items-center gap-1 text-[10px] cursor-pointer"
                    >
                      {copiedKey === 'sha_boot' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>Copy</span>
                    </button>
                  </div>
                  <div className="p-2 rounded-xl text-[11px] break-all border bg-white border-slate-200 text-blue-700">
                    {selectedFirmware.sha256BootImg}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-0.5">
                    <span>recovery.img (Recovery Ramdisk)</span>
                    <button
                      type="button"
                      onClick={() => copyText(selectedFirmware.sha256RecoveryImg, 'sha_rec')}
                      className="text-[#0071e3] hover:underline flex items-center gap-1 text-[10px] cursor-pointer"
                    >
                      {copiedKey === 'sha_rec' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>Copy</span>
                    </button>
                  </div>
                  <div className="p-2 rounded-xl text-[11px] break-all border bg-white border-slate-200 text-blue-700">
                    {selectedFirmware.sha256RecoveryImg}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-2xl border space-y-2 bg-slate-50 border-slate-200 text-slate-900">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold font-mono text-blue-700 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Fastboot Partition Flash Commands</span>
                </span>
                <button
                  type="button"
                  onClick={() => copyText(selectedFirmware.flashCommands.join('\n'), 'fastboot_cmds')}
                  className="text-xs text-[#0071e3] hover:underline flex items-center gap-1 cursor-pointer font-mono"
                >
                  {copiedKey === 'fastboot_cmds' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>Copy Sequence</span>
                </button>
              </div>
              <pre className="text-[11px] font-mono leading-relaxed p-3 rounded-xl bg-white border border-slate-200 text-slate-800 overflow-x-auto">
                {selectedFirmware.flashCommands.join('\n')}
              </pre>
              <p className="text-[10px] text-slate-600 font-sans">
                Note: {selectedFirmware.notes}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SHA-256 VERIFIER */}
      {activeSubTab === 'hasher' && (
        <div className="p-6 sm:p-8 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-6">
          <div>
            <h3 className="text-xl font-bold text-slate-900">Cryptographic Partition Checksum Verifier (SHA-256)</h3>
            <p className="text-xs mt-1 leading-relaxed text-slate-600">
              Verify <code>boot.img</code> or <code>recovery.img</code> SHA-256 hashes against official OEM manifests before flashing.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1.5">Target Partition Image</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTargetHashType('boot')}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                    targetHashType === 'boot' ? 'bg-[#0071e3] text-white border-[#0071e3]' : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  boot.img (Kernel)
                </button>
                <button
                  type="button"
                  onClick={() => setTargetHashType('recovery')}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                    targetHashType === 'recovery' ? 'bg-[#0071e3] text-white border-[#0071e3]' : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  recovery.img (Recovery)
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1.5">Target OEM Model</label>
              <div className="px-4 py-2 rounded-xl border bg-slate-50 border-slate-200 text-xs font-mono font-bold text-slate-900 flex items-center justify-between">
                <span>{selectedFirmware.marketingName} ({selectedFirmware.codename})</span>
                <span className="text-[#0071e3]">Android {selectedFirmware.latestAndroidVersion.split(' ')[1]}</span>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 space-y-1.5">
            <span className="text-[11px] font-semibold text-slate-500">
              Expected Official OEM Hash ({targetHashType}.img):
            </span>
            <div className="text-xs font-mono break-all font-semibold text-emerald-700">
              {expectedHash}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-700 block">Paste Computed SHA-256 Checksum:</label>
            <input
              type="text"
              value={hashInput}
              onChange={(e) => setHashInput(e.target.value)}
              placeholder="Paste SHA-256 hash here..."
              className="w-full p-3.5 rounded-2xl font-mono text-xs border bg-white border-slate-300 text-slate-900 focus:outline-none focus:border-[#0071e3]"
            />
          </div>

          {!isHashEmpty && (
            <div className={`p-4 rounded-2xl border flex items-center gap-3 ${
              isHashClean ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}>
              {isHashClean ? <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" /> : <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />}
              <div className="text-xs">
                <span className="font-bold font-mono">
                  {isHashClean ? 'CHECKSUM VERIFIED (SAFE TO FLASH)' : 'CHECKSUM MISMATCH (CORRUPTED / WRONG FIRMWARE)'}
                </span>
                <p className="mt-0.5 text-[11px]">
                  {isHashClean
                    ? 'The computed partition hash matches the official OEM image bit-for-bit.'
                    : 'The hash does not match the official OEM release.'}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: LIVE SSRF-HARDENED AUDIT WEBHOOK DISPATCH */}
      {activeSubTab === 'webhook' && (
        <div className="p-6 sm:p-8 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-6">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 text-[#0071e3] border border-blue-200 text-xs font-semibold mb-2">
              <Share2 className="w-3.5 h-3.5" />
              <span>Server-Relayed HTTP POST Webhook (/api/webhook/dispatch)</span>
            </div>
            <h3 className="text-xl font-bold text-slate-900">Enterprise Staging Audit Webhook API</h3>
            <p className="text-xs mt-1 leading-relaxed text-slate-600">
              Dispatch live staging telemetry and SHA-256 signed JSON payloads directly to your public HTTPS endpoint. Private RFC-1918/loopback hosts are blocked by SSRF policy.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Target Webhook Endpoint URL</label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://webhook.site/your-endpoint-id"
                className="w-full px-3.5 py-2.5 rounded-xl text-xs font-mono border bg-white border-slate-300 text-slate-900 focus:outline-none focus:border-[#0071e3]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Technician / Station Operator</label>
              <input
                type="text"
                value={technicianName}
                onChange={(e) => setTechnicianName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl text-xs border bg-white border-slate-300 text-slate-900 focus:outline-none focus:border-[#0071e3]"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">Audit Notes &amp; Staging Summary</label>
            <input
              type="text"
              value={webhookNotes}
              onChange={(e) => setWebhookNotes(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl text-xs border bg-white border-slate-300 text-slate-900 focus:outline-none focus:border-[#0071e3]"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold font-mono text-slate-800">
                JSON Request Payload (X-PowerStage-Digest Signed):
              </span>
              <button
                type="button"
                onClick={() => copyText(JSON.stringify(currentWebhookPayload, null, 2), 'webhook_payload')}
                className="text-xs text-[#0071e3] hover:underline flex items-center gap-1 cursor-pointer font-mono"
              >
                {copiedKey === 'webhook_payload' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>Copy JSON</span>
              </button>
            </div>

            <pre className="p-4 rounded-2xl font-mono text-[11px] leading-relaxed border bg-slate-50 border-slate-200 text-slate-800 overflow-x-auto max-h-[240px]">
              {JSON.stringify(currentWebhookPayload, null, 2)}
            </pre>
          </div>

          {webhookError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-mono text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{webhookError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="flex items-center gap-2 text-xs font-mono text-slate-600">
              <span>Method: <strong className="text-emerald-700">POST</strong></span>
              <span>·</span>
              <span>Relay: <strong>/api/webhook/dispatch</strong></span>
            </div>

            <button
              type="button"
              onClick={() => void handleDispatchWebhook()}
              disabled={isDispatching}
              className="px-6 py-2.5 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] disabled:opacity-50 text-white text-xs font-semibold shadow-sm flex items-center gap-2 cursor-pointer transition-all"
            >
              {isDispatching ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{isDispatching ? 'Transmitting...' : 'Dispatch Real Webhook'}</span>
            </button>
          </div>

          {webhookResponse && (
            <div className="p-4 rounded-2xl border bg-emerald-50 border-emerald-200 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                  <span className="text-xs font-bold font-mono text-emerald-800">HTTP {webhookResponse.statusText}</span>
                  <span className="text-[11px] text-slate-600 font-mono">({webhookResponse.durationMs}ms latency)</span>
                </div>
                <span className="text-[11px] font-mono text-slate-600">{webhookResponse.timestamp}</span>
              </div>

              <pre className="p-3 rounded-xl font-mono text-[11px] border bg-white border-emerald-200 text-slate-800 leading-relaxed">
                {JSON.stringify(webhookResponse.responseBody, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
