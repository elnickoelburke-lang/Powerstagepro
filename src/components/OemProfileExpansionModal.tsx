/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  Globe,
  RefreshCw,
  Search,
  Filter,
  Check,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Download,
  Copy,
  Plus,
  Terminal,
  Code2,
  AlertTriangle,
  Server,
  Layers,
  Cpu,
  ChevronRight,
  Database,
  ArrowRight,
  X,
  Smartphone,
  CheckCircle2,
  Wifi,
  FileJson,
  Upload
} from 'lucide-react';
import { ExpandedOEMProfile, OEMProfileCategory, OEMProfileRegistryManifest, OEMProfile } from '../types';
import { OemProfileRegistryService } from '../services/oemProfileRegistryService';
import { generateAdbCommands } from '../data/oemProfiles';

interface OemProfileExpansionModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  onSelectProfile: (profile: OEMProfile) => void;
  colorTheme?: 'light' | 'dark';
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string) => void;
}

export const OemProfileExpansionModal: React.FC<OemProfileExpansionModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onSelectProfile,
  onLogTelemetry
}) => {

  // Remote registry state
  const [manifest, setManifest] = useState<OEMProfileRegistryManifest | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [registryUrl, setRegistryUrl] = useState<string>('/api/oem-profiles/registry');
  const [customUrlInput, setCustomUrlInput] = useState<string>('');
  const [showUrlConfig, setShowUrlConfig] = useState<boolean>(false);
  const [lastSyncMs, setLastSyncMs] = useState<number>(0);
  const [syncTimestamp, setSyncTimestamp] = useState<string>('');

  // Filtering & search
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedManufacturer, setSelectedManufacturer] = useState<string>('All');

  // Inspector & Custom Profile creation state
  const [inspectingProfile, setInspectingProfile] = useState<ExpandedOEMProfile | null>(null);
  const [isCreatingCustom, setIsCreatingCustom] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [customForm, setCustomForm] = useState({
    name: '',
    manufacturer: '',
    category: 'Enterprise Rugged & POS' as OEMProfileCategory,
    setupPackage: '',
    launcherPackage: 'com.android.launcher3',
    secondaryPackages: 'com.google.android.setupwizard',
    customNotes: ''
  });

  // Fetch registry on modal open
  useEffect(() => {
    if (isOpen) {
      loadRegistry();
    }
  }, [isOpen]);

  const loadRegistry = async (targetUrl?: string) => {
    setIsLoading(true);
    setFetchError(null);
    const start = performance.now();

    try {
      const data = await OemProfileRegistryService.fetchRemoteRegistry(targetUrl || registryUrl);
      const elapsed = Math.round(performance.now() - start);
      setManifest(data);
      setLastSyncMs(elapsed);
      setSyncTimestamp(new Date().toLocaleTimeString());
      onLogTelemetry?.('success', `Dynamic OEM Registry loaded in ${elapsed}ms (${data.profiles.length} profiles available)`);
    } catch (err: any) {
      setFetchError(err.message || 'Failed to fetch remote registry');
      onLogTelemetry?.('warn', `OEM Registry fetch warning: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleApplyCustomUrl = () => {
    if (!customUrlInput.trim()) return;
    setRegistryUrl(customUrlInput.trim());
    loadRegistry(customUrlInput.trim());
    setShowUrlConfig(false);
  };

  const handleResetToDefaultUrl = () => {
    const defaultUrl = '/api/oem-profiles/registry';
    setRegistryUrl(defaultUrl);
    setCustomUrlInput('');
    loadRegistry(defaultUrl);
    setShowUrlConfig(false);
  };

  const copyToClipboard = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleSelectAndActivate = (profile: ExpandedOEMProfile) => {
    onSelectProfile(profile);
    onLogTelemetry?.('action', `OEM Profile switched to expanded package: ${profile.name} (${profile.setupPackage})`);
  };

  const handleSaveCustomProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customForm.name || !customForm.setupPackage) return;

    const newProfile = OemProfileRegistryService.createCustomProfile({
      name: customForm.name,
      manufacturer: customForm.manufacturer || 'Custom OEM',
      category: customForm.category,
      setupPackage: customForm.setupPackage,
      launcherPackage: customForm.launcherPackage,
      secondaryPackages: customForm.secondaryPackages.split(',').map(s => s.trim()).filter(Boolean),
      customNotes: customForm.customNotes || 'User-defined custom OEM staging profile'
    });

    if (manifest) {
      setManifest({
        ...manifest,
        totalProfiles: manifest.totalProfiles + 1,
        profiles: [newProfile, ...manifest.profiles]
      });
    }

    // Save to local storage
    const existing = OemProfileRegistryService.loadSavedExpandedProfiles();
    OemProfileRegistryService.saveExpandedProfiles([newProfile, ...existing]);

    // Automatically select the newly created profile
    onSelectProfile(newProfile);
    setIsCreatingCustom(false);
    onLogTelemetry?.('success', `Created & activated custom OEM package: ${newProfile.name}`);
    
    // Reset form
    setCustomForm({
      name: '',
      manufacturer: '',
      category: 'Enterprise Rugged & POS',
      setupPackage: '',
      launcherPackage: 'com.android.launcher3',
      secondaryPackages: 'com.google.android.setupwizard',
      customNotes: ''
    });
  };

  // Filtered profiles
  const filteredProfiles = useMemo(() => {
    if (!manifest?.profiles) return [];
    return manifest.profiles.filter((p) => {
      // Category filter
      if (selectedCategory !== 'All' && p.category !== selectedCategory) {
        return false;
      }
      // Manufacturer filter
      if (selectedManufacturer !== 'All' && p.manufacturer !== selectedManufacturer) {
        return false;
      }
      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = p.name.toLowerCase().includes(q);
        const matchesMfr = p.manufacturer.toLowerCase().includes(q);
        const matchesPkg = p.setupPackage.toLowerCase().includes(q);
        const matchesLauncher = p.launcherPackage.toLowerCase().includes(q);
        const matchesNotes = p.customNotes.toLowerCase().includes(q);
        return matchesName || matchesMfr || matchesPkg || matchesLauncher || matchesNotes;
      }
      return true;
    });
  }, [manifest, selectedCategory, selectedManufacturer, searchQuery]);

  // Unique manufacturers for filter dropdown
  const manufacturers = useMemo(() => {
    if (!manifest?.profiles) return [];
    const set = new Set(manifest.profiles.map(p => p.manufacturer));
    return ['All', ...Array.from(set).sort()];
  }, [manifest]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-6xl rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl flex flex-col max-h-[94vh] overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-cyan-600 to-blue-600 text-white shadow-md shadow-blue-500/20">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base tracking-tight text-slate-900">OEM Profile Expansion Library</h3>
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200">
                  Remote JSON Registry
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Dynamically fetch, inspect, and select OEM setup packages beyond the baseline factory profiles
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsCreatingCustom(true)}
              className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Author Custom Profile</span>
            </button>

            <button
              onClick={onClose}
              className="p-2 rounded-xl transition-colors cursor-pointer hover:bg-slate-200/70 text-slate-500 hover:text-slate-900"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Live Registry Remote Sync Bar */}
        <div className="px-6 py-2.5 border-b border-slate-200 bg-slate-50/70 text-xs flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 font-mono text-[11px]">
            <span className="flex items-center gap-1.5 text-emerald-700 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Connected
            </span>
            <span className="text-slate-300 hidden sm:inline">|</span>
            <span className="text-slate-600 truncate max-w-[260px] sm:max-w-md">
              Endpoint: <span className="text-cyan-700 font-semibold">{registryUrl}</span>
            </span>
            {lastSyncMs > 0 && (
              <span className="text-slate-500 hidden md:inline">
                ({lastSyncMs}ms latency · synced {syncTimestamp})
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowUrlConfig(!showUrlConfig)}
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 transition cursor-pointer"
            >
              <Server className="w-3 h-3 text-cyan-600" />
              <span>Change Registry URL</span>
            </button>

            <button
              onClick={() => loadRegistry()}
              disabled={isLoading}
              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Remote URL Configuration Bar (collapsible) */}
        {showUrlConfig && (
          <div className="px-6 py-3 border-b border-cyan-200 bg-cyan-50 space-y-2 shrink-0">
            <span className="text-xs font-bold text-cyan-800 block">
              Configure Remote JSON Registry URL / Enterprise Feed:
            </span>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customUrlInput}
                onChange={(e) => setCustomUrlInput(e.target.value)}
                placeholder="e.g. /api/oem-profiles/registry or https://your-server.com/oem-feed.json"
                className="flex-1 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs font-mono outline-hidden focus:border-cyan-500"
              />
              <button
                onClick={handleApplyCustomUrl}
                className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold transition cursor-pointer"
              >
                Fetch Custom
              </button>
              <button
                onClick={handleResetToDefaultUrl}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs transition cursor-pointer"
              >
                Reset Default
              </button>
            </div>
          </div>
        )}

        {/* Search, Filter Pills & Counter */}
        <div className="px-6 py-3 border-b border-slate-200 bg-white space-y-3 shrink-0">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by device model, manufacturer, setup package, or launcher..."
                className="w-full pl-9 pr-3 py-2 rounded-xl text-xs border bg-slate-50 border-slate-200 text-slate-900 focus:border-blue-500 focus:bg-white outline-hidden transition"
              />
            </div>

            {/* Manufacturer Selector */}
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 whitespace-nowrap">OEM:</span>
              <select
                value={selectedManufacturer}
                onChange={(e) => setSelectedManufacturer(e.target.value)}
                className="px-3 py-2 rounded-xl text-xs border bg-slate-50 border-slate-200 text-slate-900 outline-hidden transition font-medium"
              >
                {manufacturers.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>

              <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-cyan-50 border border-cyan-200 text-cyan-700 font-semibold shrink-0">
                {filteredProfiles.length} / {manifest?.totalProfiles || 0}
              </span>
            </div>
          </div>

          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
            {['All', 'Enterprise Rugged & POS', 'Flagship Consumer', 'Automotive & Kiosk', 'Gaming & Specialized', 'Regional & Carrier'].map((cat) => {
              const isSelected = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1 rounded-xl text-xs font-medium whitespace-nowrap transition cursor-pointer ${
                    isSelected
                      ? 'bg-cyan-600 text-white shadow-xs font-bold'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Content Area */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4 bg-slate-50/40">
          {isLoading ? (
            <div className="py-20 flex flex-col items-center justify-center space-y-3">
              <RefreshCw className="w-8 h-8 text-cyan-600 animate-spin" />
              <p className="text-sm font-medium text-slate-500">
                Querying remote OEM setup package registry...
              </p>
            </div>
          ) : fetchError ? (
            <div className="p-6 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 space-y-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
                <h4 className="font-bold text-sm">Failed to Load Remote Registry</h4>
              </div>
              <p className="text-xs leading-relaxed">{fetchError}</p>
              <div className="flex items-center gap-2 pt-2">
                <button
                  onClick={() => loadRegistry()}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition cursor-pointer"
                >
                  Retry Connection
                </button>
                <button
                  onClick={handleResetToDefaultUrl}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium transition cursor-pointer"
                >
                  Use Built-in Local Fallback
                </button>
              </div>
            </div>
          ) : filteredProfiles.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <Cpu className="w-8 h-8 mx-auto text-slate-400" />
              <p className="text-sm font-semibold text-slate-500">No OEM profiles matched your filters.</p>
              <button
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('All');
                  setSelectedManufacturer('All');
                }}
                className="text-xs text-cyan-700 hover:underline cursor-pointer font-medium"
              >
                Clear all filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredProfiles.map((p) => {
                const isSelected = p.id === selectedProfile.id;
                return (
                  <div
                    key={p.id}
                    className={`p-4 rounded-2xl border transition-all flex flex-col justify-between ${
                      isSelected
                        ? 'bg-cyan-50/70 border-cyan-500 shadow-md ring-1 ring-cyan-500/30'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-md'
                    }`}
                  >
                    <div>
                      {/* Top Badges */}
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 font-medium truncate">
                          {p.manufacturer}
                        </span>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {p.verifiedCompatibility === 'VERIFIED_GOLD' && (
                            <span className="flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200">
                              <ShieldCheck className="w-3 h-3" /> Gold
                            </span>
                          )}
                          <span className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${
                            isSelected
                              ? 'bg-cyan-600 text-white font-extrabold'
                              : 'bg-slate-100 text-slate-600'
                          }`}>
                            {p.versionTag || 'v1.0'}
                          </span>
                        </div>
                      </div>

                      {/* Device / Package Title */}
                      <h4 className="text-sm font-bold tracking-tight text-slate-900 line-clamp-2">
                        {p.name}
                      </h4>

                      {/* Category Tag */}
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-cyan-700 font-medium">
                        <Layers className="w-3 h-3" />
                        <span>{p.category || 'General OEM'}</span>
                      </div>

                      {/* Package ID Pill */}
                      <div className="mt-3 p-2 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                          <span>Primary Setup Package:</span>
                          <button
                            onClick={() => copyToClipboard(`pkg-${p.id}`, p.setupPackage)}
                            className="hover:text-slate-900 transition cursor-pointer"
                            title="Copy package name"
                          >
                            {copiedKey === `pkg-${p.id}` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                        <code className="text-[11px] font-mono text-cyan-700 break-all block">
                          {p.setupPackage}
                        </code>
                      </div>

                      {/* Target Specs Summary */}
                      <p className="text-[11px] text-slate-600 mt-2 line-clamp-2 leading-relaxed">
                        {p.customNotes}
                      </p>
                    </div>

                    {/* Footer Controls */}
                    <div className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                      <button
                        onClick={() => setInspectingProfile(p)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 transition cursor-pointer"
                      >
                        <Code2 className="w-3.5 h-3.5 text-blue-600" />
                        <span>Inspect Spec</span>
                      </button>

                      <button
                        onClick={() => handleSelectAndActivate(p)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                          isSelected
                            ? 'bg-cyan-600 text-white shadow-xs'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        }`}
                      >
                        {isSelected ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Active Profile</span>
                          </>
                        ) : (
                          <>
                            <span>Select &amp; Activate</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer info bar */}
        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 text-slate-600 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-medium">Active Selection:</span>
            <span className="font-mono text-cyan-700 font-bold">{selectedProfile.name}</span>
            <span className="text-[11px] font-mono text-slate-500">({selectedProfile.setupPackage})</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                if (manifest?.profiles) {
                  const json = JSON.stringify(manifest, null, 2);
                  const blob = new Blob([json], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `PowerStage_OEM_Registry_${manifest.registryVersion}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }
              }}
              className="hover:text-slate-900 font-medium flex items-center gap-1 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-cyan-600" />
              <span>Export Full Registry JSON</span>
            </button>
          </div>
        </div>
      </div>

      {/* Profile Detail Inspector Modal */}
      {inspectingProfile && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-cyan-50 border border-cyan-200 text-cyan-700">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-base text-slate-900">{inspectingProfile.name}</h4>
                  <span className="text-xs font-mono text-cyan-700">{inspectingProfile.manufacturer} · {inspectingProfile.category}</span>
                </div>
              </div>
              <button
                onClick={() => setInspectingProfile(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Package Geometry */}
            <div className="space-y-2 text-xs">
              <span className="font-bold uppercase tracking-wider text-slate-500 text-[10px] block">
                Package Architecture &amp; Dismissal Targets
              </span>
              <div className="p-3 rounded-xl bg-slate-50 font-mono space-y-1.5 border border-slate-200">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Primary Setup Package:</span>
                  <span className="text-cyan-700 font-bold">{inspectingProfile.setupPackage}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Launcher Package:</span>
                  <span className="text-slate-800">{inspectingProfile.launcherPackage}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Secondary Services:</span>
                  <span className="text-slate-800">{inspectingProfile.secondaryPackages.length} packages</span>
                </div>
                {inspectingProfile.secondaryPackages.map((pkg, idx) => (
                  <div key={idx} className="pl-4 text-[11px] text-slate-600">
                    ↳ {pkg}
                  </div>
                ))}
              </div>
            </div>

            {/* Generated ADB Pipeline */}
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold uppercase tracking-wider text-slate-500 text-[10px] flex items-center gap-1">
                  <Terminal className="w-3.5 h-3.5 text-emerald-600" />
                  Generated 38ms Staging Pipeline
                </span>
                <button
                  onClick={() => copyToClipboard('adb-pipeline', generateAdbCommands(inspectingProfile).join('\n'))}
                  className="text-cyan-700 hover:text-cyan-800 text-[11px] font-mono font-semibold flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'adb-pipeline' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'adb-pipeline' ? 'Copied Pipeline!' : 'Copy Pipeline'}</span>
                </button>
              </div>

              <pre className="p-3 rounded-xl bg-slate-50 font-mono text-[11px] text-emerald-700 border border-slate-200 whitespace-pre-wrap max-h-48 overflow-y-auto">
                {generateAdbCommands(inspectingProfile).join('\n')}
              </pre>
            </div>

            {/* Action Bar */}
            <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200">
              <button
                onClick={() => setInspectingProfile(null)}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                Close
              </button>
              <button
                onClick={() => {
                  handleSelectAndActivate(inspectingProfile);
                  setInspectingProfile(null);
                }}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Select &amp; Activate This Profile</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Author Custom Profile Modal */}
      {isCreatingCustom && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in">
          <form
            onSubmit={handleSaveCustomProfile}
            className="w-full max-w-xl rounded-2xl border border-emerald-200 bg-white text-slate-900 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600">
                  <Plus className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-base text-slate-900">Author Custom OEM Setup Package</h4>
                  <p className="text-xs text-slate-500">Define a custom setup wizard package for private or unlisted hardware</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreatingCustom(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-medium mb-1">Profile / Device Model Name *</label>
                <input
                  type="text"
                  required
                  value={customForm.name}
                  onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                  placeholder="e.g. Panasonic Toughbook FZ-T1 / Custom Carrier POS"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 outline-hidden focus:border-emerald-500 focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Manufacturer *</label>
                  <input
                    type="text"
                    required
                    value={customForm.manufacturer}
                    onChange={(e) => setCustomForm({ ...customForm, manufacturer: e.target.value })}
                    placeholder="e.g. Panasonic"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 outline-hidden focus:border-emerald-500 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-medium mb-1">Category</label>
                  <select
                    value={customForm.category}
                    onChange={(e) => setCustomForm({ ...customForm, category: e.target.value as OEMProfileCategory })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 outline-hidden focus:border-emerald-500 focus:bg-white"
                  >
                    <option value="Enterprise Rugged & POS">Enterprise Rugged &amp; POS</option>
                    <option value="Flagship Consumer">Flagship Consumer</option>
                    <option value="Automotive & Kiosk">Automotive &amp; Kiosk</option>
                    <option value="Gaming & Specialized">Gaming &amp; Specialized</option>
                    <option value="Regional & Carrier">Regional &amp; Carrier</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Primary Setup Wizard Package *</label>
                <input
                  type="text"
                  required
                  value={customForm.setupPackage}
                  onChange={(e) => setCustomForm({ ...customForm, setupPackage: e.target.value })}
                  placeholder="e.g. com.panasonic.mobile.setupwizard"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-cyan-700 outline-hidden focus:border-emerald-500 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Launcher Target Package</label>
                <input
                  type="text"
                  value={customForm.launcherPackage}
                  onChange={(e) => setCustomForm({ ...customForm, launcherPackage: e.target.value })}
                  placeholder="e.g. com.panasonic.mobile.launcher or com.android.launcher3"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-slate-800 outline-hidden focus:border-emerald-500 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Secondary Packages (comma separated)</label>
                <input
                  type="text"
                  value={customForm.secondaryPackages}
                  onChange={(e) => setCustomForm({ ...customForm, secondaryPackages: e.target.value })}
                  placeholder="com.google.android.setupwizard, com.oem.oobe"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono text-slate-700 outline-hidden focus:border-emerald-500 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-medium mb-1">Engineering Notes</label>
                <textarea
                  rows={2}
                  value={customForm.customNotes}
                  onChange={(e) => setCustomForm({ ...customForm, customNotes: e.target.value })}
                  placeholder="Hardware notes, chipset, or special staging details..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 outline-hidden focus:border-emerald-500 focus:bg-white"
                />
              </div>
            </div>

            <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setIsCreatingCustom(false)}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Save &amp; Activate Custom Profile</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
