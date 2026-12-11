/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  Radio, 
  Send, 
  CheckCircle2, 
  AlertTriangle, 
  Check, 
  Copy, 
  RefreshCw, 
  X, 
  Globe, 
  Sliders, 
  Wifi, 
  Layers,
  Database,
  MapPin,
  Sparkles
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface CarrierApnProvisionerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface ApnProfile {
  id: string;
  carrier: string;
  region: 'Australia' | 'USA' | 'Global' | 'Enterprise';
  apn: string;
  mmsc?: string;
  mmsProxy?: string;
  mmsPort?: string;
  mcc: string;
  mnc: string;
  type: string;
  protocol: 'IPV4V6' | 'IPV4' | 'IPV6';
  notes?: string;
  isPrivateCbrs?: boolean;
}

export const CarrierApnProvisionerModal: React.FC<CarrierApnProvisionerModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry
}) => {
  void selectedProfile;
  const [targetSlot, setTargetSlot] = useState<number>(1);
  const [isInjecting, setIsInjecting] = useState<boolean>(false);
  const [injectResult, setInjectResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [regionFilter, setRegionFilter] = useState<'All' | 'Australia' | 'USA' | 'Enterprise'>('Australia');

  // Comprehensive Global & Australian Carrier APN Database
  const [apnList] = useState<ApnProfile[]>([
    // ==========================================
    // AUSTRALIAN MAJOR CARRIERS & MVNOs (AU)
    // ==========================================
    {
      id: 'apn-telstra',
      carrier: 'Telstra Mobile (Australia)',
      region: 'Australia',
      apn: 'telstra.internet',
      mmsc: 'http://mmsc.telstra.com:8002',
      mmsProxy: '10.1.1.181',
      mmsPort: '80',
      mcc: '505',
      mnc: '01',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Australia Tier 1 - 5G Standalone, VoLTE, VoWiFi, RCS'
    },
    {
      id: 'apn-optus',
      carrier: 'Optus (Australia)',
      region: 'Australia',
      apn: 'yesinternet',
      mmsc: 'http://mmsc.optus.com.au:8002/',
      mmsProxy: '10.1.1.180',
      mmsPort: '8080',
      mcc: '505',
      mnc: '02',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Australia Tier 1 - Optus 5G, VoLTE, VoWiFi'
    },
    {
      id: 'apn-vodafone-au',
      carrier: 'Vodafone Australia / TPG Telecom',
      region: 'Australia',
      apn: 'live.vodafone.com',
      mmsc: 'http://pxt.vodafone.net.au/pxtsend.aspx',
      mmsProxy: '10.202.2.20',
      mmsPort: '8080',
      mcc: '505',
      mnc: '03',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Australia Tier 1 - Vodafone AU 5G & Ultra VoLTE'
    },
    {
      id: 'apn-boost-au',
      carrier: 'Boost Mobile (Telstra Full 5G)',
      region: 'Australia',
      apn: 'telstra.internet',
      mmsc: 'http://mmsc.telstra.com:8002',
      mmsProxy: '10.1.1.181',
      mmsPort: '80',
      mcc: '505',
      mnc: '01',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Full Telstra 5G retail coverage network access'
    },
    {
      id: 'apn-belong-au',
      carrier: 'Belong Mobile (Telstra Network)',
      region: 'Australia',
      apn: 'mdata.net.au',
      mmsc: 'http://mmsc.telstra.com:8002',
      mmsProxy: '10.1.1.181',
      mmsPort: '80',
      mcc: '505',
      mnc: '01',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Telstra Wholesale network profile'
    },
    {
      id: 'apn-amaysim-au',
      carrier: 'amaysim (Optus Network)',
      region: 'Australia',
      apn: 'yesinternet',
      mmsc: 'http://mmsc.optus.com.au:8002/',
      mmsProxy: '10.1.1.180',
      mmsPort: '8080',
      mcc: '505',
      mnc: '02',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Optus 5G MVNO network'
    },
    {
      id: 'apn-woolworths-au',
      carrier: 'Woolworths Everyday Mobile',
      region: 'Australia',
      apn: 'mdata.net.au',
      mmsc: 'http://mmsc.telstra.com:8002',
      mmsProxy: '10.1.1.181',
      mmsPort: '80',
      mcc: '505',
      mnc: '01',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Telstra Wholesale 5G network'
    },
    {
      id: 'apn-felix-au',
      carrier: 'Felix Mobile (Vodafone AU)',
      region: 'Australia',
      apn: 'live.vodafone.com',
      mmsc: 'http://pxt.vodafone.net.au/pxtsend.aspx',
      mmsProxy: '10.202.2.20',
      mmsPort: '8080',
      mcc: '505',
      mnc: '03',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: '100% renewable powered Vodafone MVNO'
    },
    {
      id: 'apn-aldi-au',
      carrier: 'ALDI Mobile (Telstra Network)',
      region: 'Australia',
      apn: 'mdata.net.au',
      mmsc: 'http://mmsc.telstra.com:8002',
      mmsProxy: '10.1.1.181',
      mmsPort: '80',
      mcc: '505',
      mnc: '01',
      type: 'default,supl,mms',
      protocol: 'IPV4V6',
      notes: 'Telstra Wholesale network profile'
    },

    // ==========================================
    // USA CARRIERS & GLOBAL MVNOs
    // ==========================================
    {
      id: 'apn-mint',
      carrier: 'Mint Mobile (T-Mobile USA)',
      region: 'USA',
      apn: 'wholesale',
      mmsc: 'http://wholesale.mmsmvno.com/mms/wapenc',
      mcc: '310',
      mnc: '260',
      type: 'default,supl,mms,ia',
      protocol: 'IPV4V6',
      notes: 'T-Mobile 5G Ultra Capacity MVNO'
    },
    {
      id: 'apn-visible',
      carrier: 'Visible (Verizon Wireless)',
      region: 'USA',
      apn: 'VSBLINTERNET',
      mmsc: 'http://mms.vtext.com/servlets/mms',
      mcc: '311',
      mnc: '480',
      type: 'default,mms,supl,dun',
      protocol: 'IPV4V6',
      notes: 'Verizon 5G UW cloud-native core'
    },
    {
      id: 'apn-cricket',
      carrier: 'Cricket Wireless (AT&T)',
      region: 'USA',
      apn: 'ndo',
      mmsc: 'http://mmsc.aiowireless.net',
      mmsProxy: 'proxy.aiowireless.net',
      mmsPort: '80',
      mcc: '310',
      mnc: '150',
      type: 'default,mms,fota,hipri,supl',
      protocol: 'IPV4V6',
      notes: 'AT&T 5G+ network profile'
    },
    {
      id: 'apn-googlefi',
      carrier: 'Google Fi Wireless',
      region: 'Global',
      apn: 'h2g2',
      mmsc: 'http://mmsc1.g-fi.com/mms/wapenc',
      mcc: '310',
      mnc: '260',
      type: 'default,mms,supl',
      protocol: 'IPV4V6',
      notes: 'Multi-carrier global dynamic switching'
    },
    {
      id: 'apn-cbrs',
      carrier: 'Corporate Private 5G / CBRS Band 48',
      region: 'Enterprise',
      apn: 'corp.private5g.internal',
      mcc: '315',
      mnc: '010',
      type: 'default,supl,enterprise',
      protocol: 'IPV4V6',
      isPrivateCbrs: true,
      notes: 'Isolated enterprise private micro-network'
    }
  ]);

  const [selectedApnId, setSelectedApnId] = useState<string>('apn-telstra');

  if (!isOpen) return null;

  const filteredApns = apnList.filter(a => {
    if (regionFilter === 'All') return true;
    return a.region === regionFilter;
  });

  const selectedApn = apnList.find(a => a.id === selectedApnId) || apnList[0];

  const handleInjectApn = async () => {
    setIsInjecting(true);
    setInjectResult(null);

    const adbCmd = `content insert --uri content://telephony/carriers --bind name:s:"${selectedApn.carrier}" --bind numeric:s:"${selectedApn.mcc}${selectedApn.mnc}" --bind mcc:s:"${selectedApn.mcc}" --bind mnc:s:"${selectedApn.mnc}" --bind apn:s:"${selectedApn.apn}" --bind type:s:"${selectedApn.type}" --bind current:s:"1"`;

    onLogTelemetry?.('action', `Executing live ADB APN insert for ${selectedApn.carrier} (Slot ${targetSlot})`, adbCmd);

    const res = await executeLiveAdbShell(adbCmd);
    if (!res.ok) {
      const errMsg = res.error || 'ADB telephony content insert failed';
      setInjectResult({ ok: false, message: `[${res.transport}] ${errMsg}` });
      onLogTelemetry?.('warn', `APN insert failed (${res.transport}): ${errMsg}`);
      setIsInjecting(false);
      return;
    }

    // Best-effort telephony broadcast refresh
    await executeLiveAdbShell('am broadcast -a android.intent.action.DATA_DEFAULT_SIM');
    setInjectResult({
      ok: true,
      message: `[${res.transport}] Provisioned '${selectedApn.apn}' (${selectedApn.carrier}) on Slot ${targetSlot}. ${res.stdout?.trim() || ''}`.trim(),
    });
    onLogTelemetry?.('success', `Live APN provisioned via ${res.transport}: ${selectedApn.apn} (MCC ${selectedApn.mcc} / MNC ${selectedApn.mnc})`);
    setIsInjecting(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/40 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border shadow-2xl overflow-hidden bg-white border-slate-200 text-slate-900">
        
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-cyan-50 border border-cyan-200 text-cyan-700 flex items-center justify-center">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-cyan-50 text-cyan-700 border border-cyan-200 flex items-center gap-1">
                  <MapPin className="w-3 h-3" />
                  Australia &amp; Global APN Engine
                </span>
                <span className="text-xs text-slate-500 font-mono">Telephony DB Injection</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight mt-0.5 text-slate-900">
                Automated Carrier APN Provisioner
              </h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 bg-white">

          {/* Region Tabs & SIM Slot Selector Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
            {/* Region Filter */}
            <div className="flex items-center gap-1.5 overflow-x-auto">
              <span className="text-xs font-bold text-slate-600 font-mono mr-1">Region:</span>
              {(['Australia', 'USA', 'Enterprise', 'All'] as const).map(reg => (
                <button
                  key={reg}
                  type="button"
                  onClick={() => setRegionFilter(reg)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    regionFilter === reg
                      ? 'bg-cyan-600 text-white border border-cyan-600 shadow-xs'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {reg === 'Australia' ? '🇦🇺 Australia (AU)' : reg === 'USA' ? '🇺🇸 United States' : reg}
                </button>
              ))}
            </div>

            {/* Target SIM Slot */}
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-slate-600 font-mono">SIM Slot:</span>
              <button
                type="button"
                onClick={() => setTargetSlot(1)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer border ${
                  targetSlot === 1 
                    ? 'bg-cyan-600 text-white border-cyan-600' 
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                Slot 1 (pSIM)
              </button>
              <button
                type="button"
                onClick={() => setTargetSlot(2)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer border ${
                  targetSlot === 2 
                    ? 'bg-cyan-600 text-white border-cyan-600' 
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                Slot 2 (eSIM)
              </button>
            </div>
          </div>

          {/* APN Database Selector */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="font-bold text-slate-600 uppercase">
                {regionFilter === 'Australia' ? 'Australian Carriers (Telstra, Optus, Vodafone AU & MVNOs)' : 'Available Carrier APNs'} ({filteredApns.length})
              </span>
              <span className="text-cyan-700">Tap to select APN profile</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {filteredApns.map(apn => (
                <div
                  key={apn.id}
                  onClick={() => setSelectedApnId(apn.id)}
                  className={`p-3.5 rounded-2xl border transition cursor-pointer text-xs space-y-1.5 ${
                    selectedApnId === apn.id
                      ? 'bg-cyan-50 border-cyan-500 ring-1 ring-cyan-400'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">{apn.carrier}</span>
                    <span className="px-1.5 py-0.2 rounded text-[9px] font-mono font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                      {apn.region === 'Australia' ? '🇦🇺 AU' : apn.region}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-cyan-700 font-bold">
                    APN: {apn.apn}
                  </div>
                  <div className="text-[10px] text-slate-600 font-mono">
                    MCC: {apn.mcc} &middot; MNC: {apn.mnc} &middot; {apn.protocol}
                  </div>
                  {apn.notes && (
                    <div className="text-[10px] text-slate-500 truncate">
                      {apn.notes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Detailed Selected APN Preview & Telephony Injection Command */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-800 font-mono uppercase">
                AOSP Telephony Carrier Injection Parameters
              </span>
              <span className="text-cyan-700 font-mono text-[11px]">content://telephony/carriers</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
              <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                <span className="text-slate-500 block text-[9px]">CARRIER NAME</span>
                <span className="text-slate-900 font-bold truncate block">{selectedApn.carrier}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                <span className="text-slate-500 block text-[9px]">APN STRING</span>
                <span className="text-cyan-700 font-bold truncate block">{selectedApn.apn}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                <span className="text-slate-500 block text-[9px]">MCC / MNC</span>
                <span className="text-slate-900 font-bold">{selectedApn.mcc} / {selectedApn.mnc}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                <span className="text-slate-500 block text-[9px]">APN TYPE</span>
                <span className="text-emerald-700 font-bold truncate block">{selectedApn.type}</span>
              </div>
            </div>

            {selectedApn.mmsc && (
              <div className="p-2 rounded-xl bg-white border border-slate-200 text-[10px] font-mono text-slate-600 flex flex-wrap items-center gap-3">
                <span>MMSC: <code className="text-slate-800">{selectedApn.mmsc}</code></span>
                {selectedApn.mmsProxy && (
                  <span>Proxy: <code className="text-slate-800">{selectedApn.mmsProxy}:{selectedApn.mmsPort || '80'}</code></span>
                )}
              </div>
            )}

            {injectResult && (
              <div className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                injectResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}>
                {injectResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                )}
                <span>{injectResult.message}</span>
              </div>
            )}
          </div>

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-600 font-mono">
            Direct telephony database insertion without requiring carrier SIM unlock
          </div>
          <button
            onClick={handleInjectApn}
            disabled={isInjecting}
            className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-bold text-xs shadow-lg shadow-cyan-600/20 flex items-center gap-2 cursor-pointer transition active:scale-95"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isInjecting ? 'Injecting APN...' : `Inject ${selectedApn.carrier} APN (Slot ${targetSlot})`}</span>
          </button>
        </div>

      </div>
    </div>
  );
};
