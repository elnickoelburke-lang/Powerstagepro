/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { OEMProfile, ExpandedOEMProfile, OEMProfileRegistryManifest } from '../types';
import { OEM_PROFILES, generateAdbCommands } from '../data/oemProfiles';
import { OemProfileRegistryService } from '../services/oemProfileRegistryService';
import { 
  Layers, 
  Check, 
  ExternalLink, 
  ShieldCheck, 
  Terminal, 
  Globe, 
  RefreshCw, 
  Search, 
  Plus, 
  Sparkles,
  ArrowRight,
  Copy,
  Smartphone,
  Cpu,
  Server,
  ArrowLeftRight,
  KeyRound
} from 'lucide-react';
import { OemProfileExpansionModal } from './OemProfileExpansionModal';
import { OemConfigProfileSwitcher } from './OemConfigProfileSwitcher';
import { RemoteKeyProvisioningPanel } from './RemoteKeyProvisioningPanel';

interface OemProfilesViewProps {
  selectedProfile: OEMProfile;
  onSelectProfile: (profile: OEMProfile) => void;
  allOemProfiles?: OEMProfile[];
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string) => void;
}

export const OemProfilesView: React.FC<OemProfilesViewProps> = ({
  selectedProfile,
  onSelectProfile,
  allOemProfiles,
  onLogTelemetry
}) => {
  const [activeCatalogTab, setActiveCatalogTab] = useState<'baseline' | 'expansion' | 'oemconfig' | 'rkp'>('baseline');
  const [isExpansionModalOpen, setIsExpansionModalOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Remote registry state
  const [remoteManifest, setRemoteManifest] = useState<OEMProfileRegistryManifest | null>(null);
  const [isFetchingRemote, setIsFetchingRemote] = useState<boolean>(false);

  // Automatically fetch remote registry when user opens the expansion tab
  useEffect(() => {
    if (activeCatalogTab === 'expansion' && !remoteManifest && !isFetchingRemote) {
      fetchRemoteProfiles();
    }
  }, [activeCatalogTab]);

  const fetchRemoteProfiles = async () => {
    setIsFetchingRemote(true);
    try {
      const manifest = await OemProfileRegistryService.fetchRemoteRegistry();
      setRemoteManifest(manifest);
      onLogTelemetry?.('success', `Dynamic OEM Registry loaded: ${manifest.profiles.length} expansion packages available`);
    } catch (err: any) {
      console.warn('Failed to load remote registry in view:', err);
    } finally {
      setIsFetchingRemote(false);
    }
  };

  const copyToClipboard = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Profiles list for current catalog tab
  const currentProfiles = useMemo(() => {
    if (activeCatalogTab === 'baseline') {
      const base = allOemProfiles || OEM_PROFILES;
      if (!searchQuery.trim()) return base;
      const q = searchQuery.toLowerCase().trim();
      return base.filter(p => 
        p.name.toLowerCase().includes(q) ||
        p.manufacturer.toLowerCase().includes(q) ||
        p.setupPackage.toLowerCase().includes(q)
      );
    } else {
      const list = remoteManifest?.profiles || [];
      if (!searchQuery.trim()) return list;
      const q = searchQuery.toLowerCase().trim();
      return list.filter(p => 
        p.name.toLowerCase().includes(q) ||
        p.manufacturer.toLowerCase().includes(q) ||
        p.setupPackage.toLowerCase().includes(q) ||
        p.launcherPackage.toLowerCase().includes(q)
      );
    }
  }, [activeCatalogTab, allOemProfiles, remoteManifest, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Top Banner with Expansion Callout */}
      <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-cyan-50 border border-cyan-200 text-cyan-700">
                <Globe className="w-4 h-4" />
              </span>
              <h3 className="text-base font-bold tracking-tight text-slate-900">
                OEM Setup Wizard Matrix &amp; Profile Expansion Hub
              </h3>
              <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200">
                21+ Remote Packages
              </span>
            </div>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Every manufacturer uses a distinct Out-Of-Box Experience (OOBE) setup wizard package, Knox service, or provision key. Select from standard factory baselines or dynamically fetch additional enterprise rugged, POS, automotive, and global OEM packages from the remote JSON registry.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setIsExpansionModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-2 transition cursor-pointer shadow-xs"
            >
              <Globe className="w-4 h-4" />
              <span>Open Remote Registry Hub</span>
            </button>
          </div>
        </div>

        {/* Tab & Search Bar */}
        <div className="mt-5 pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveCatalogTab('baseline')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                activeCatalogTab === 'baseline'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200 bg-slate-100'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Factory Baseline Profiles ({OEM_PROFILES.length})</span>
            </button>

            <button
              onClick={() => setActiveCatalogTab('expansion')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                activeCatalogTab === 'expansion'
                  ? 'bg-cyan-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200 bg-slate-100'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Remote Expansion Library ({remoteManifest?.totalProfiles || 21})</span>
              {isFetchingRemote && <RefreshCw className="w-3 h-3 animate-spin" />}
            </button>

            <button
              onClick={() => setActiveCatalogTab('oemconfig')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                activeCatalogTab === 'oemconfig'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200 bg-slate-100'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>OEMConfig Profile Switcher</span>
            </button>

            <button
              onClick={() => setActiveCatalogTab('rkp')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                activeCatalogTab === 'rkp'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200 bg-slate-100'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Remote Key Provisioning (RKP)</span>
            </button>
          </div>

          {/* Quick Search */}
          {activeCatalogTab !== 'oemconfig' && activeCatalogTab !== 'rkp' && (
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search profiles or packages..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs border outline-hidden transition bg-slate-50 border-slate-300 text-slate-900 focus:border-blue-500"
              />
            </div>
          )}
        </div>
      </div>

      {activeCatalogTab === 'oemconfig' ? (
        <OemConfigProfileSwitcher
          selectedProfile={selectedProfile}
          onLogTelemetry={onLogTelemetry}
        />
      ) : activeCatalogTab === 'rkp' ? (
        <RemoteKeyProvisioningPanel
          selectedProfile={selectedProfile}
          onLogTelemetry={onLogTelemetry}
        />
      ) : (
        <>

      {/* Profiles Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {currentProfiles.map((p) => {
          const isSelected = p.id === selectedProfile.id;
          const isExpanded = 'category' in p;

          return (
            <div
              key={p.id}
              onClick={() => onSelectProfile(p)}
              className={`p-5 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between ${
                isSelected
                  ? 'bg-cyan-50 border-cyan-500 shadow-sm ring-1 ring-cyan-500/30 text-slate-900'
                  : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-xs text-slate-900'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-500 font-medium">{p.manufacturer}</span>
                    {isExpanded && (
                      <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-cyan-50 text-cyan-700 border border-cyan-200">
                        Expansion
                      </span>
                    )}
                  </div>

                  {isSelected && (
                    <span className="text-xs text-cyan-700 font-bold flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Active
                    </span>
                  )}
                </div>

                <h4 className="text-sm font-semibold mt-1 line-clamp-2 text-slate-900">
                  {p.name}
                </h4>

                <div className="mt-3 space-y-2 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Primary Package</span>
                    <code className="text-blue-700 font-mono text-[11px] break-all block">
                      {p.setupPackage}
                    </code>
                  </div>

                  <div>
                    <span className="text-slate-500 block text-[11px]">Launcher Target</span>
                    <code className="text-slate-700 font-mono text-[11px] break-all block">
                      {p.launcherPackage}
                    </code>
                  </div>

                  <p className="text-[11px] text-slate-600 mt-2 line-clamp-2">
                    {p.customNotes}
                  </p>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between text-xs">
                <span className="text-slate-500 text-[11px]">
                  {p.provisionSettings.length} keys · {p.secondaryPackages.length + 1} packages
                </span>
                <span className={`text-[11px] font-medium flex items-center gap-1 ${isSelected ? 'text-cyan-700 font-bold' : 'text-slate-500'}`}>
                  {isSelected ? 'Selected' : 'Use Profile →'}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Profile Detail Deep Dive */}
      <div className="p-5 rounded-2xl border space-y-4 bg-white border-slate-200 text-slate-900 shadow-xs">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider flex items-center gap-2 text-slate-900">
            <Terminal className="w-4 h-4 text-emerald-600" />
            Active Staging Pipeline for {selectedProfile.name}
          </h4>

          <button
            onClick={() => copyToClipboard('active-pipeline', generateAdbCommands(selectedProfile).join('\n'))}
            className="text-blue-600 hover:text-blue-700 text-xs font-mono flex items-center gap-1 cursor-pointer"
          >
            {copiedKey === 'active-pipeline' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === 'active-pipeline' ? 'Copied Pipeline!' : 'Copy Pipeline'}</span>
          </button>
        </div>

        <div className="bg-slate-50 rounded-xl p-4 font-mono text-xs text-slate-800 border border-slate-200 space-y-2 overflow-x-auto">
          {generateAdbCommands(selectedProfile).map((cmd, idx) => (
            <div key={idx} className={cmd.startsWith('#') ? 'text-slate-500 font-semibold' : 'text-blue-700'}>
              {cmd}
            </div>
          ))}
        </div>
      </div>
        </>
      )}

      {/* OEM Profile Expansion Modal */}
      <OemProfileExpansionModal
        isOpen={isExpansionModalOpen}
        onClose={() => setIsExpansionModalOpen(false)}
        selectedProfile={selectedProfile}
        onSelectProfile={(profile) => {
          onSelectProfile(profile);
          setIsExpansionModalOpen(false);
        }}
        onLogTelemetry={onLogTelemetry}
      />
    </div>
  );
};
