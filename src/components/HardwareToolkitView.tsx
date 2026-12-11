/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { OEMProfile, DeviceDeveloperState } from '../types';
import { useVirtualAdbConnection } from '../hooks/useVirtualAdbConnection';
import { serialPortBridge } from '../utils/webSerialManager';
import { executeLiveAdbShell, executeLiveHostAdb } from '../utils/hardwareAdbBridge';
import {
  SAMSUNG_USB_SETTINGS_MODES,
  type SamsungUsbSettingsModeId,
} from '../utils/samsungUsbCompositionProtocols';
import { AssetLabelGeneratorModal } from './AssetLabelGeneratorModal';
import { BatchStagingHubView, HubSlotDevice } from './BatchStagingHubView';
import { FastbootFlasherView } from './FastbootFlasherView';
import { QualcommEdlClientView } from './QualcommEdlClientView';
import { RefurbisherCertificateModal } from './RefurbisherCertificateModal';
import { NistDataErasureModal } from './NistDataErasureModal';
import { HardwareQcTestSuiteModal } from './HardwareQcTestSuiteModal';
import { EnterpriseMdmProvisionerModal } from './EnterpriseMdmProvisionerModal';
import { FleetEsimManagerModal } from './FleetEsimManagerModal';
import { ImeiBlacklistCheckerModal } from './ImeiBlacklistCheckerModal';
import { VirtualComDriverAutoInstallerModal } from './VirtualComDriverAutoInstallerModal';
import { OemPartsSerializationModal } from './OemPartsSerializationModal';
import { BulkApkSideloadModal } from './BulkApkSideloadModal';
import { UsbPdChargingAnalyzerModal } from './UsbPdChargingAnalyzerModal';
import { CrashForensicBlackboxModal } from './CrashForensicBlackboxModal';
import { CarrierApnProvisionerModal } from './CarrierApnProvisionerModal';
import { FleetSettingsStandardizerModal } from './FleetSettingsStandardizerModal';
import { 
  Wrench, 
  Cpu, 
  Award, 
  Battery, 
  BatteryCharging, 
  RotateCcw, 
  Trash2, 
  Radio, 
  Lock, 
  Unlock, 
  Smartphone, 
  Terminal, 
  Check, 
  Copy, 
  RefreshCw, 
  AlertTriangle, 
  ShieldCheck, 
  ShieldAlert,
  Layers, 
  Activity, 
  ExternalLink,
  Flame,
  Zap,
  Power,
  ChevronRight,
  Info,
  Sliders,
  CheckCircle2,
  Gauge,
  Wifi,
  Printer,
  QrCode,
  FileSpreadsheet,
  Key,
  Cable,
  Building2,
  DollarSign,
  Search,
  Download,
  FileCode,
  Sparkles
} from 'lucide-react';

interface HardwareToolkitViewProps {
  selectedProfile: OEMProfile;
  developerState?: DeviceDeveloperState;
  onToggleAdbDebugging?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  onNavigateToTab?: (tab: string) => void;
  initialSubTab?: 'csc' | 'fastboot' | 'edl' | 'battery' | 'reboot' | 'debloat' | 'triage' | 'batch' | 'ota';
}

// Carrier CSC Database (SamFw-inspired)
interface CscProfile {
  code: string;
  name: string;
  region: string;
  features: string[];
  recommendedFor: string;
}

const CSC_DATABASE: CscProfile[] = [
  {
    code: 'XSA',
    name: 'Australia Factory Unlocked (Open Retail)',
    region: 'Australia / Oceania',
    features: ['Zero Carrier Bloatware', 'All AU 5G Bands (n78, n5, n28, n40)', 'Telstra/Optus/Vodafone VoLTE & VoWiFi', 'Australian Emergency Cell Broadcasts (000)'],
    recommendedFor: 'Enterprise default staging in Australia'
  },
  {
    code: 'TEL',
    name: 'Telstra (Australia)',
    region: 'Australia / Oceania',
    features: ['Telstra 5G Standalone (SA)', 'Telstra VoLTE & Wi-Fi Calling', 'Telstra RCS Messaging', 'Emergency Network Priority'],
    recommendedFor: 'Telstra enterprise fleet deployments'
  },
  {
    code: 'OPS',
    name: 'Optus (Australia)',
    region: 'Australia / Oceania',
    features: ['Optus 5G Ultra Fast', 'Optus VoLTE & VoWiFi Calling', 'Carrier Aggregation Band 1/3/7/28'],
    recommendedFor: 'Optus corporate staging & MVNOs (amaysim, Aussie Broadband)'
  },
  {
    code: 'VAU',
    name: 'Vodafone Australia / TPG',
    region: 'Australia / Oceania',
    features: ['Vodafone 5G Fast Connect', 'VoLTE & Wi-Fi Calling', 'TPG Network Interop'],
    recommendedFor: 'Vodafone AU and Felix Mobile fleets'
  },
  {
    code: 'XAA',
    name: 'USA Factory Unlocked',
    region: 'North America',
    features: ['Zero Carrier Bloatware', 'All US Bands (AT&T, VZW, TMB)', 'Clean AOSP Provisioning'],
    recommendedFor: 'Enterprise default staging'
  },
  {
    code: 'VZW',
    name: 'Verizon Wireless',
    region: 'North America',
    features: ['Verizon 5G Ultra Wideband', 'VoLTE & Wi-Fi Calling', 'CDMA Fallback Configs'],
    recommendedFor: 'Verizon fleet deployments'
  },
  {
    code: 'ATT',
    name: 'AT&T Mobility',
    region: 'North America',
    features: ['AT&T 5G+ Standalone', 'FirstNet Emergency Ready', 'Advanced Messaging (RCS)'],
    recommendedFor: 'AT&T enterprise contracts'
  },
  {
    code: 'TMB',
    name: 'T-Mobile USA',
    region: 'North America',
    features: ['T-Mobile Ultra Capacity 5G', 'Native Wi-Fi Calling', 'SA 5G Carrier Aggregation'],
    recommendedFor: 'T-Mobile fleet deployments'
  },
  {
    code: 'EUX',
    name: 'European Union Open',
    region: 'Europe',
    features: ['GDPR Compliant Telemetry', 'Zero Carrier Pre-installs', 'Dual SIM + eSIM Support'],
    recommendedFor: 'European multi-country fleets'
  },
  {
    code: 'INS',
    name: 'India / Global Call-Record',
    region: 'Asia / Global',
    features: ['Native In-Call Audio Recorder (No Beep)', 'Dual VoLTE & VoWiFi', 'Clean Modem Profile'],
    recommendedFor: 'Logistics QA & recording compliance'
  },
  {
    code: 'THL',
    name: 'Thailand Open',
    region: 'Southeast Asia',
    features: ['Native Stock Call Recording', 'Zero Carrier Locks', 'Global 5G Bands Active'],
    recommendedFor: 'International hardware QA'
  },
];

// Debloat Presets
interface DebloatPackage {
  name: string;
  desc: string;
  enabled: boolean;
  tier?: 'SAFE' | 'CAUTION' | 'ESSENTIAL';
  isUninstalled?: boolean;
}

interface DebloatPreset {
  id: string;
  name: string;
  carrier: string;
  packages: DebloatPackage[];
}

const INITIAL_DEBLOAT_PRESETS: DebloatPreset[] = [
  {
    id: 'vzw',
    name: 'Verizon Bloatware Suite',
    carrier: 'Verizon',
    packages: [
      { name: 'com.vzw.hss.myverizon', desc: 'My Verizon account background agent', enabled: true, tier: 'SAFE' },
      { name: 'com.telecomsys.directedsms.android.vzw', desc: 'Verizon Push SMS carrier service', enabled: true, tier: 'SAFE' },
      { name: 'com.verizon.mips.services', desc: 'Verizon Location & Diagnostic Analytics', enabled: true, tier: 'SAFE' },
      { name: 'com.vzw.apnlib', desc: 'Verizon APN lock enforcer', enabled: true, tier: 'CAUTION' },
      { name: 'com.logia.mentum.android.vzw', desc: 'Verizon AppSelect store auto-installer', enabled: true, tier: 'SAFE' },
      { name: 'com.verizon.llkagent', desc: 'Verizon Location Lock Agent', enabled: true, tier: 'SAFE' },
      { name: 'com.cequint.ecid', desc: 'Verizon Caller Name ID subscription nag', enabled: true, tier: 'SAFE' }
    ]
  },
  {
    id: 'att',
    name: 'AT&T Carrier Services Suite',
    carrier: 'AT&T',
    packages: [
      { name: 'com.att.myWireless', desc: 'MyAT&T background account sync', enabled: true, tier: 'SAFE' },
      { name: 'com.asurion.android.mobilerecovery.att', desc: 'AT&T Mobile Insurance carrier stub', enabled: true, tier: 'SAFE' },
      { name: 'com.att.callprotect', desc: 'AT&T Call Protect daemon', enabled: true, tier: 'SAFE' },
      { name: 'com.att.dh', desc: 'AT&T Device Help telemetry tracker', enabled: true, tier: 'SAFE' },
      { name: 'com.drivemode', desc: 'AT&T DriveMode background service', enabled: true, tier: 'SAFE' },
      { name: 'com.att.mobilesecurity', desc: 'AT&T Mobile Security background scanner', enabled: true, tier: 'SAFE' }
    ]
  },
  {
    id: 'tmb',
    name: 'T-Mobile & Sprint Suite',
    carrier: 'T-Mobile',
    packages: [
      { name: 'com.tmobile.pr.mytmobile', desc: 'T-Mobile Account & App Manager', enabled: true, tier: 'SAFE' },
      { name: 'com.tmobile.echolocate', desc: 'T-Mobile network diagnostic telemetry', enabled: true, tier: 'SAFE' },
      { name: 'com.tmobile.vvm.mbm', desc: 'Visual Voicemail carrier agent', enabled: true, tier: 'SAFE' },
      { name: 'com.prereport.tmo', desc: 'Carrier network feedback daemon', enabled: true, tier: 'SAFE' },
      { name: 'com.sprint.zone', desc: 'Sprint Zone legacy carrier portal', enabled: true, tier: 'SAFE' }
    ]
  },
  {
    id: 'tracfone',
    name: 'Tracfone & Straight Talk',
    carrier: 'Tracfone / MVNO',
    packages: [
      { name: 'com.tracfone.generic.otaupdate', desc: 'Tracfone OTA activation nag service', enabled: true, tier: 'SAFE' },
      { name: 'com.wsl.cardroid', desc: 'Straight Talk carrier telemetry agent', enabled: true, tier: 'SAFE' },
      { name: 'com.tracfone.preload', desc: 'Preloaded carrier partner ad stubs', enabled: true, tier: 'SAFE' }
    ]
  },
  {
    id: 'samsung_bloat',
    name: 'Samsung Galaxy Ad & Bloatware',
    carrier: 'Samsung OEM',
    packages: [
      { name: 'com.samsung.android.bixby.agent', desc: 'Bixby Voice background listener', enabled: true, tier: 'SAFE' },
      { name: 'com.samsung.android.app.spage', desc: 'Samsung Free / Daily news ad feed', enabled: true, tier: 'SAFE' },
      { name: 'com.samsung.android.arzone', desc: 'AR Emoji & AR Zone bundle (1.1 GB RAM)', enabled: true, tier: 'SAFE' },
      { name: 'com.sec.android.app.samsungapps', desc: 'Galaxy Store push notification advertiser', enabled: true, tier: 'SAFE' },
      { name: 'com.samsung.android.rubin.app', desc: 'Samsung Rubin Customization Service', enabled: true, tier: 'SAFE' }
    ]
  },
  {
    id: 'meta',
    name: 'Meta / Facebook Background Suite',
    carrier: 'OEM Meta',
    packages: [
      { name: 'com.facebook.katana', desc: 'Facebook Client App', enabled: true, tier: 'SAFE' },
      { name: 'com.facebook.system', desc: 'Facebook App Installer root-daemon', enabled: true, tier: 'SAFE' },
      { name: 'com.facebook.appmanager', desc: 'Facebook App Manager silent updater', enabled: true, tier: 'SAFE' },
      { name: 'com.facebook.services', desc: 'Facebook background location tracker', enabled: true, tier: 'SAFE' }
    ]
  },
  {
    id: 'kiosk',
    name: 'Enterprise Kiosk Minimalist Mode',
    carrier: 'AOSP Kiosk',
    packages: [
      { name: 'com.google.android.youtube', desc: 'YouTube Retail Client', enabled: true, tier: 'SAFE' },
      { name: 'com.android.chrome', desc: 'Chrome Browser (replace with kiosk lock)', enabled: false, tier: 'CAUTION' },
      { name: 'com.google.android.apps.photos', desc: 'Google Photos cloud sync', enabled: true, tier: 'SAFE' },
      { name: 'com.google.android.videos', desc: 'Google TV / Movies store', enabled: true, tier: 'SAFE' }
    ]
  }
];

export const HardwareToolkitView: React.FC<HardwareToolkitViewProps> = ({
  selectedProfile,
  developerState,
  onToggleAdbDebugging,
  onLogTelemetry,
  onNavigateToTab,
  initialSubTab
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'csc' | 'fastboot' | 'edl' | 'battery' | 'reboot' | 'debloat' | 'triage' | 'batch' | 'ota'>(initialSubTab || 'triage');

  React.useEffect(() => {
    if (initialSubTab) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Specific USB Debugging Toggle State
  const [localAdbEnabled, setLocalAdbEnabled] = useState<boolean>(true);
  const isAdbActive = developerState ? developerState.isAdbEnabled : localAdbEnabled;

  // Live Virtual ADB Port & Authorization Hook
  const adbConn = useVirtualAdbConnection(developerState, isAdbActive);

  // Asset Label & Refurbishment Certificate Modals
  const [isLabelModalOpen, setIsLabelModalOpen] = useState<boolean>(false);
  const [isCertModalOpen, setIsCertModalOpen] = useState<boolean>(false);

  // Enterprise Staging, QC & Driver Modals
  const [isNistModalOpen, setIsNistModalOpen] = useState<boolean>(false);
  const [isQcModalOpen, setIsQcModalOpen] = useState<boolean>(false);
  const [isMdmModalOpen, setIsMdmModalOpen] = useState<boolean>(false);
  const [isEsimModalOpen, setIsEsimModalOpen] = useState<boolean>(false);
  const [isBlacklistModalOpen, setIsBlacklistModalOpen] = useState<boolean>(false);
  const [isDriverModalOpen, setIsDriverModalOpen] = useState<boolean>(false);

  // Next-Gen Industry Capabilities Modals
  const [isPartsModalOpen, setIsPartsModalOpen] = useState<boolean>(false);
  const [isApkModalOpen, setIsApkModalOpen] = useState<boolean>(false);
  const [isChargingModalOpen, setIsChargingModalOpen] = useState<boolean>(false);
  const [isCrashModalOpen, setIsCrashModalOpen] = useState<boolean>(false);
  const [isApnModalOpen, setIsApnModalOpen] = useState<boolean>(false);
  const [isFleetSettingsModalOpen, setIsFleetSettingsModalOpen] = useState<boolean>(false);

  // WebSerial COM connection state for Direct Modem AT Console
  const [isSerialConnected, setIsSerialConnected] = useState<boolean>(() => serialPortBridge.isConnected());
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [selectedUsbSettingsMode, setSelectedUsbSettingsMode] = useState<SamsungUsbSettingsModeId>('RMNET_DM_MODEM_ADPL_QDSS');

  useEffect(() => {
    const unsubStatus = serialPortBridge.onStatus((status) => {
      setIsSerialConnected(status === 'connected');
    });
    const unsubData = serialPortBridge.onData((_bytes, text) => {
      const timeStr = new Date().toTimeString().slice(0, 8);
      setAtConsoleHistory(prev => {
        if (prev.length > 0 && prev[prev.length - 1].response === '[Awaiting modem response...]') {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...updated[updated.length - 1],
            response: text,
          };
          return updated;
        }
        return [...prev.slice(-14), { cmd: 'RX', response: text, timestamp: timeStr }];
      });
      setIsExecutingAt(false);
    });
    return () => {
      unsubStatus();
      unsubData();
    };
  }, []);

  const handleConnectSerialModem = async () => {
    setHardwareError(null);
    const res = await serialPortBridge.requestAndOpenPort(115200);
    if (!res.success) {
      setHardwareError(res.error || 'Failed to open WebSerial modem port.');
      onLogTelemetry?.('warn', `WebSerial connection failed: ${res.error}`);
    } else {
      setIsSerialConnected(true);
      onLogTelemetry?.('success', `WebSerial COM port opened @ 115200 baud (VID 0x${(res.info?.usbVendorId ?? 0).toString(16)})`);
    }
  };

  // Hardware Knox Warranty Fuse & Dual-SIM Carrier Lock State (unprobed until queried)
  const [knoxWarrantyBit, setKnoxWarrantyBit] = useState<'0x0' | '0x1' | 'Unprobed'>('Unprobed');
  const [bootloaderLockProp, setBootloaderLockProp] = useState<string>('Unprobed');
  const [verifiedBootProp, setVerifiedBootProp] = useState<string>('Unprobed');
  const [simSlots, setSimSlots] = useState({
    slot1: {
      type: 'Physical Nano-SIM',
      iccid: 'Unprobed',
      imei: 'Unprobed',
      carrier: 'Unprobed',
      operatorMccMnc: '--',
      subsidyLock: 'UNPROBED',
      simState: 'NOT PROBED'
    },
    slot2: {
      type: 'Embedded eSIM (eUICC)',
      eid: 'Unprobed',
      imei: 'Unprobed',
      carrier: 'Unprobed',
      operatorMccMnc: '--',
      subsidyLock: 'UNPROBED',
      simState: 'NOT PROBED'
    }
  });
  const [isRefreshingSim, setIsRefreshingSim] = useState<boolean>(false);

  // Knox Guard (KG) State Auditor
  const [kgState, setKgState] = useState<'UNPROBED' | 'COMPLETED' | 'PRENORMAL' | 'LOCKED'>('UNPROBED');
  const [isUnenrollingKg, setIsUnenrollingKg] = useState<boolean>(false);

  const handleReadHardwareSecurityProps = async () => {
    setHardwareError(null);
    const cmd = 'getprop ro.boot.warranty_bit && echo "|" && getprop ro.boot.flash.locked && echo "|" && getprop ro.boot.verifiedbootstate && echo "|" && getprop ro.boot.kg.state';
    const res = await executeLiveAdbShell(cmd);
    if (!res.ok) {
      setHardwareError(res.error || 'Connect device over WebUSB or Host ADB to read Knox & Bootloader fuses.');
      onLogTelemetry?.('warn', `Security fuse read failed: ${res.error}`);
      return;
    }
    const parts = res.stdout.split('|').map(s => s.trim());
    const wBit = parts[0] === '1' || parts[0] === '0x1' ? '0x1' : '0x0';
    setKnoxWarrantyBit(wBit);
    setBootloaderLockProp(parts[1] === '0' ? '0 (UNLOCKED)' : parts[1] === '1' ? '1 (LOCKED)' : parts[1] || 'Unknown');
    setVerifiedBootProp(parts[2] || 'Unknown');
    const kgRaw = (parts[3] || '').toUpperCase();
    setKgState(kgRaw === 'LOCKED' || kgRaw === 'PRENORMAL' ? kgRaw : 'COMPLETED');
    onLogTelemetry?.('success', `Read live security props (${res.transport}): Knox=${wBit}, BL=${parts[1] || '?'}, KG=${kgRaw || 'COMPLETED'}`);
  };

  const handleUnenrollKg = async () => {
    setIsUnenrollingKg(true);
    setHardwareError(null);
    const cmd = 'am broadcast -a com.sec.knox.action.KG_UNENROLL';
    onLogTelemetry?.('action', 'Sending Knox Guard unenroll broadcast over live ADB', cmd);
    const res = await executeLiveAdbShell(cmd);
    setIsUnenrollingKg(false);
    if (!res.ok) {
      setHardwareError(res.error || 'Failed to send KG unenroll broadcast.');
      onLogTelemetry?.('warn', `KG unenroll failed: ${res.error}`);
      return;
    }
    setKgState('COMPLETED');
    onLogTelemetry?.('success', `Knox Guard unenroll broadcast dispatched (${res.transport}): ${res.stdout || 'Broadcast sent'}`);
  };

  // Interactive Modem AT Command Console State (Live WebSerial UART only)
  const [atCommandInput, setAtCommandInput] = useState<string>('AT+DEVCONINFO');
  const [isExecutingAt, setIsExecutingAt] = useState<boolean>(false);
  const [atConsoleHistory, setAtConsoleHistory] = useState<{ cmd: string; response: string; timestamp: string }[]>([]);

  const handleSendAtCommand = async (customCmd?: string) => {
    const cmdToSend = (customCmd || atCommandInput).trim();
    if (!cmdToSend) return;
    setHardwareError(null);

    const timeStr = new Date().toTimeString().slice(0, 8);
    if (!serialPortBridge.isConnected()) {
      const msg = 'HARDWARE REQUIRED: No WebSerial COM port open. Click "Connect Serial Modem" first.';
      setAtConsoleHistory(prev => [...prev.slice(-12), { cmd: cmdToSend, response: msg, timestamp: timeStr }]);
      onLogTelemetry?.('warn', msg, cmdToSend);
      return;
    }

    setIsExecutingAt(true);
    onLogTelemetry?.('action', `Transmitting AT command via WebSerial: ${cmdToSend}`);
    setAtConsoleHistory(prev => [...prev.slice(-12), { cmd: cmdToSend, response: '[Awaiting modem response...]', timestamp: timeStr }]);

    const ok = await serialPortBridge.write(`${cmdToSend}\r\n`);
    if (!ok) {
      setIsExecutingAt(false);
      setAtConsoleHistory(prev => {
        const updated = [...prev];
        updated[updated.length - 1] = { ...updated[updated.length - 1], response: 'ERROR: Serial write failed.' };
        return updated;
      });
    } else {
      setAtCommandInput('');
      setTimeout(() => setIsExecutingAt(false), 1500);
    }
  };

  const handleRefreshSim = async () => {
    setIsRefreshingSim(true);
    setHardwareError(null);
    const cmd = 'getprop gsm.sim.operator.alpha && echo "|" && getprop gsm.sim.operator.numeric && echo "|" && getprop gsm.sim.state && echo "|" && getprop ro.boot.serialno';
    onLogTelemetry?.('action', 'Querying telephony props via live ADB', cmd);

    const res = await executeLiveAdbShell(cmd);
    setIsRefreshingSim(false);
    if (!res.ok) {
      setHardwareError(res.error || 'Connect device over WebUSB or Host ADB to query telephony state.');
      onLogTelemetry?.('warn', `Telephony query failed: ${res.error}`);
      return;
    }

    const parts = res.stdout.split('|').map(s => s.trim());
    const carriers = (parts[0] || '').split(',');
    const numerics = (parts[1] || '').split(',');
    const states = (parts[2] || '').split(',');

    setSimSlots({
      slot1: {
        type: 'Physical Nano-SIM',
        iccid: 'Query via RIL/OMAPI',
        imei: parts[3] || 'USB Device',
        carrier: carriers[0] || 'No Carrier / Empty',
        operatorMccMnc: numerics[0] || '--',
        subsidyLock: states[0] === 'NETWORK_LOCKED' ? 'NETWORK LOCKED' : states[0] === 'READY' || states[0] === 'LOADED' ? 'SIM READY' : (states[0] || 'ABSENT'),
        simState: states[0] || 'ABSENT'
      },
      slot2: {
        type: 'Embedded eSIM (eUICC)',
        eid: 'Query via euicc service',
        imei: parts[3] || 'USB Device',
        carrier: carriers[1] || 'No Profile Active',
        operatorMccMnc: numerics[1] || '--',
        subsidyLock: states[1] === 'NETWORK_LOCKED' ? 'NETWORK LOCKED' : states[1] === 'READY' || states[1] === 'LOADED' ? 'SIM READY' : (states[1] || 'ABSENT'),
        simState: states[1] || 'ABSENT'
      }
    });
    onLogTelemetry?.('success', `Telephony state updated from hardware (${res.transport}): SIM1=${states[0] || 'ABSENT'}`);
  };

  // Auto-Repair Connection State
  const [repairStatusMessage, setRepairStatusMessage] = useState<string | null>(null);

  const handleAutoRepair = async () => {
    setRepairStatusMessage('Restarting ADB & requesting live WebUSB handset authentication...');
    onLogTelemetry?.('action', 'Initiating live ADB connection repair routine');
    const ok = await adbConn.autoRepairConnection((cmd, desc) => {
      onLogTelemetry?.('action', desc, cmd);
      setRepairStatusMessage(desc);
    });
    if (ok) {
      setRepairStatusMessage('Hardware ADB connection authorized and operational.');
      onLogTelemetry?.('success', 'Hardware ADB connection repaired and authorized.');
    } else {
      setRepairStatusMessage('Repair aborted: no physical Android USB device authorized or interface claimed by another client.');
      onLogTelemetry?.('warn', 'ADB repair did not bind a physical device.');
    }
    setTimeout(() => setRepairStatusMessage(null), 5000);
  };

  const handleToggleAdb = async () => {
    if (onToggleAdbDebugging) {
      onToggleAdbDebugging();
    } else {
      setLocalAdbEnabled(prev => !prev);
    }
    const nextState = !isAdbActive;
    const cmd = nextState ? 'settings put global adb_enabled 1' : 'settings put global adb_enabled 0';
    const res = await executeLiveAdbShell(cmd);
    if (res.ok) {
      onLogTelemetry?.('action', `Executed ${cmd} on hardware (${res.transport})`, cmd);
    } else {
      onLogTelemetry?.('warn', `ADB toggle local only (${res.error})`, cmd);
    }
  };

  // CSC State
  const [selectedCsc, setSelectedCsc] = useState<string>('XAA');
  const [currentDeviceCsc, setCurrentDeviceCsc] = useState<string>('Unprobed');
  const [cscOperationProgress, setCscOperationProgress] = useState<number | null>(null);
  const [cscLog, setCscLog] = useState<string[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Battery Diagnostics State (unprobed zero values until queried)
  const [batteryStats, setBatteryStats] = useState({
    cycleCount: 0,
    healthPercent: 0,
    designCapacityMah: 0,
    currentCapacityMah: 0,
    voltageMv: 0,
    tempCelsius: 0,
    technology: 'Unprobed',
    asoc: 0,
    status: 'Unprobed',
    level: 0,
    grade: 'Not Probed'
  });
  const [rawBatteryDump, setRawBatteryDump] = useState<string>('');
  const [isRefreshingBattery, setIsRefreshingBattery] = useState<boolean>(false);

  // OTA Lock State
  const [isOtaBlocked, setIsOtaBlocked] = useState<boolean>(false);

  // Debloat Presets State
  const [debloatPresets, setDebloatPresets] = useState<DebloatPreset[]>(INITIAL_DEBLOAT_PRESETS);
  const [activePresetId, setActivePresetId] = useState<string>('vzw');
  const [debloatStatusMessage, setDebloatStatusMessage] = useState<string | null>(null);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Live Samsung CSC Change via WebSerial Modem + ADB broadcast
  const handleApplyCsc = async () => {
    setHardwareError(null);
    if (!serialPortBridge.isConnected()) {
      const msg = 'HARDWARE REQUIRED: Open a Samsung Modem COM port in WebSerial (MTP & AT Diagnostic tab) before sending AT+PRECONFG.';
      setCscLog([`[ERROR] ${msg}`]);
      setHardwareError(msg);
      onLogTelemetry?.('warn', msg);
      return;
    }

    setCscOperationProgress(25);
    setCscLog([`[AT Bridge] Sending AT+DEVCONINFO over active WebSerial COM port...`]);
    onLogTelemetry?.('action', `Sending live Samsung CSC AT+PRECONFG=1,${selectedCsc}`);

    const ok1 = await serialPortBridge.write('AT+DEVCONINFO\r\n');
    if (!ok1) {
      setCscOperationProgress(null);
      setCscLog(prev => [...prev, '[ERROR] Failed writing AT+DEVCONINFO to serial port.']);
      return;
    }

    setCscOperationProgress(65);
    setCscLog(prev => [...prev, `[AT Bridge] Writing AT+PRECONFG=1,${selectedCsc}...`]);
    const ok2 = await serialPortBridge.write(`AT+PRECONFG=1,${selectedCsc}\r\n`);
    if (!ok2) {
      setCscOperationProgress(null);
      setCscLog(prev => [...prev, '[ERROR] Failed writing AT+PRECONFG to serial port.']);
      return;
    }

    setCscOperationProgress(100);
    setCurrentDeviceCsc(selectedCsc);
    setCscLog(prev => [...prev, `[Sent] AT+PRECONFG=1,${selectedCsc} transmitted to Samsung modem.`]);
    onLogTelemetry?.('success', `CSC command transmitted over WebSerial: AT+PRECONFG=1,${selectedCsc}`);
    setTimeout(() => setCscOperationProgress(null), 2500);
  };

  // Live Battery Diagnostic Refresh via WebUSB / Host ADB
  const handleRefreshBattery = async () => {
    setIsRefreshingBattery(true);
    setHardwareError(null);
    const cmd = 'dumpsys battery && echo "---SYSFS---" && head -n 1 /sys/class/power_supply/battery/cycle_count /sys/class/power_supply/battery/charge_full /sys/class/power_supply/battery/charge_full_design 2>/dev/null';
    onLogTelemetry?.('action', 'Querying live hardware battery registers', cmd);

    const res = await executeLiveAdbShell(cmd);
    setIsRefreshingBattery(false);
    if (!res.ok) {
      setHardwareError(res.error || 'Connect handset via WebUSB ADB or Host Companion to read battery registers.');
      onLogTelemetry?.('warn', `Battery register query failed: ${res.error}`);
      return;
    }

    const out = res.stdout;
    setRawBatteryDump(out);

    const levelMatch = out.match(/^\s*level:\s*(\d+)/m);
    const voltMatch = out.match(/^\s*voltage:\s*(\d+)/m);
    const tempMatch = out.match(/^\s*temperature:\s*(-?\d+)/m);
    const techMatch = out.match(/^\s*technology:\s*([^\r\n]+)/m);
    const statusMatch = out.match(/^\s*status:\s*(\d+)/m);
    const counterMatch = out.match(/Charge counter:\s*(\d+)/i);
    const cycleSysfs = out.match(/cycle_count[\r\n]+(\d+)/);
    const fullSysfs = out.match(/\/charge_full[\r\n]+(\d+)/);
    const designSysfs = out.match(/\/charge_full_design[\r\n]+(\d+)/);

    const level = levelMatch ? Number(levelMatch[1]) : 0;
    const voltageMv = voltMatch ? Number(voltMatch[1]) : 0;
    const tempCelsius = tempMatch ? Number((Number(tempMatch[1]) / 10).toFixed(1)) : 0;
    const cycleCount = cycleSysfs ? Number(cycleSysfs[1]) : 0;
    const designMah = designSysfs ? Math.round(Number(designSysfs[1]) / 1000) : 0;
    const currentMah = fullSysfs
      ? Math.round(Number(fullSysfs[1]) / 1000)
      : counterMatch
      ? Math.round(Number(counterMatch[1]) / 1000)
      : 0;
    const healthPercent = designMah > 0 && currentMah > 0 ? Number(((currentMah / designMah) * 100).toFixed(1)) : 0;
    const statusMap: Record<string, string> = { '2': 'Charging', '3': 'Discharging', '4': 'Not Charging', '5': 'Full' };

    setBatteryStats({
      cycleCount,
      healthPercent,
      designCapacityMah: designMah,
      currentCapacityMah: currentMah,
      voltageMv,
      tempCelsius,
      technology: techMatch ? techMatch[1].trim() : 'Unknown',
      asoc: Math.round(healthPercent),
      status: statusMap[statusMatch?.[1] || ''] || 'Unknown',
      level,
      grade: healthPercent >= 90 ? 'Grade A+ (Excellent)' : healthPercent >= 80 ? 'Grade B (Fair)' : healthPercent > 0 ? 'Service Recommended' : 'Measured (No Design File)'
    });
    onLogTelemetry?.('success', `Live battery registers read (${res.transport}): ${level}%, ${voltageMv}mV, ${tempCelsius}°C`);
  };

  // One-Click Reboot Action (real ADB)
  const handleExecuteReboot = async (mode: string, command: string) => {
    setHardwareError(null);
    onLogTelemetry?.('action', `Dispatching hardware reboot (${mode}): ${command}`, command);
    const argStr = command.replace(/^adb\s+/i, '');
    const res = await executeLiveHostAdb(argStr);
    if (!res.ok) {
      setHardwareError(res.error || `Failed to execute ${command}`);
      onLogTelemetry?.('warn', `Reboot command failed: ${res.error}`, command);
    } else {
      onLogTelemetry?.('success', `Reboot command dispatched (${res.transport}): ${command}`);
    }
  };

  // Toggle package in debloat preset
  const togglePackage = (presetId: string, pkgName: string) => {
    setDebloatPresets(prev => prev.map(p => {
      if (p.id === presetId) {
        return {
          ...p,
          packages: p.packages.map(pkg => pkg.name === pkgName ? { ...pkg, enabled: !pkg.enabled } : pkg)
        };
      }
      return p;
    }));
  };

  // Permanent Zero-Restore Carrier Purge (Real ADB execution per package)
  const handleExecuteDebloat = async () => {
    const currentPreset = debloatPresets.find(p => p.id === activePresetId);
    if (!currentPreset) return;
    const enabledPkgs = currentPreset.packages.filter(p => p.enabled && !p.isUninstalled);
    if (enabledPkgs.length === 0) return;

    setHardwareError(null);
    setDebloatStatusMessage(`Executing 'pm clear && pm uninstall --user 0' across ${enabledPkgs.length} packages on live device...`);
    onLogTelemetry?.('action', `Live carrier purge initiated for ${enabledPkgs.length} packages (${currentPreset.carrier})`);

    const purgedNames = new Set<string>();
    for (const pkg of enabledPkgs) {
      const cmd = `pm clear ${pkg.name} ; pm uninstall --user 0 ${pkg.name}`;
      const res = await executeLiveAdbShell(cmd);
      if (!res.ok) {
        setHardwareError(res.error || `ADB execution blocked on ${pkg.name}`);
        setDebloatStatusMessage(`Aborted after ${purgedNames.size} package(s): ${res.error}`);
        return;
      }
      purgedNames.add(pkg.name);
    }

    setDebloatPresets(prev => prev.map(p => {
      if (p.id === activePresetId) {
        return {
          ...p,
          packages: p.packages.map(pkg => purgedNames.has(pkg.name) ? { ...pkg, isUninstalled: true } : pkg)
        };
      }
      return p;
    }));

    setDebloatStatusMessage(`Live purge complete: ${purgedNames.size} package(s) processed via ADB.`);
    onLogTelemetry?.('success', `Live debloat completed for ${purgedNames.size} packages.`);
  };

  const handleToggleOtaLock = async () => {
    setHardwareError(null);
    const nextBlocked = !isOtaBlocked;
    const action = nextBlocked ? 'pm disable-user --user 0' : 'pm enable';
    const cmd = `${action} com.sec.android.soagent ; ${action} com.wssyncmldm`;
    const res = await executeLiveAdbShell(cmd);
    if (!res.ok) {
      setHardwareError(res.error || 'Connect device over WebUSB or Host ADB to modify OTA daemon state.');
      onLogTelemetry?.('warn', `OTA toggle failed: ${res.error}`, cmd);
      return;
    }
    setIsOtaBlocked(nextBlocked);
    onLogTelemetry?.('success', `OTA daemons ${nextBlocked ? 'disabled' : 'enabled'} on hardware (${res.transport})`, cmd);
  };

  const activePreset = debloatPresets.find(p => p.id === activePresetId) || debloatPresets[0];

  return (
    <div className="space-y-6">
      
      {/* Header Banner */}
      <div className="p-6 rounded-3xl border bg-white border-slate-200 text-slate-900 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border border-blue-200 bg-blue-600 text-white shadow-sm">
              <Wrench className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono">
                  SamFw Enterprise Suite
                </span>
                <span className="text-xs text-slate-300">·</span>
                <span className="text-xs font-semibold text-emerald-700">Zero-Wipe Modem &amp; Kernel Tools</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight mt-1 text-slate-900">
                Hardware Toolkit
              </h2>
              <p className="text-xs mt-1 max-w-2xl text-slate-600">
                Direct modem AT command interface, carrier CSC changer, kernel battery cycle counter, 1-click bootloader switcher, and carrier bloatware debloater.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
            {/* Target Profile Pill */}
            <span className="px-3 py-1.5 rounded-xl text-xs font-semibold border bg-slate-50 border-slate-200 text-slate-700 flex items-center gap-2">
              <Smartphone className="w-3.5 h-3.5 text-blue-600" />
              <span>Target: <strong>{selectedProfile.name}</strong></span>
            </span>

            {/* Specific USB Debugging Toggle with Visual Feedback */}
            <div className="px-3 py-1 rounded-xl border bg-slate-50 border-slate-200 flex items-center gap-2.5 shadow-xs">
              <div className="flex items-center gap-1.5 font-mono text-xs">
                <span className="relative flex h-2.5 w-2.5">
                  {adbConn.authStatus === 'authorized' && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  )}
                  {adbConn.authStatus === 'authorizing' && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                  )}
                  <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                    adbConn.authStatus === 'authorized'
                      ? 'bg-emerald-500'
                      : adbConn.authStatus === 'unauthorized' || adbConn.authStatus === 'authorizing'
                      ? 'bg-amber-500'
                      : 'bg-rose-500'
                  }`} />
                </span>
                <span className={`font-bold text-[11px] ${
                  adbConn.authStatus === 'authorized'
                    ? 'text-emerald-700'
                    : adbConn.authStatus === 'unauthorized' || adbConn.authStatus === 'authorizing'
                    ? 'text-amber-700'
                    : 'text-rose-700'
                }`}>
                  {adbConn.authStatus === 'authorized'
                    ? 'ADB ONLINE'
                    : adbConn.authStatus === 'authorizing'
                    ? 'AUTHORIZING'
                    : adbConn.authStatus === 'unauthorized'
                    ? 'UNAUTHORIZED'
                    : 'ADB OFFLINE'}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-[10px] text-slate-500 font-bold">
                  {adbConn.isPortListening ? `PORT ${adbConn.port}` : 'CLOSED'}
                </span>
                {adbConn.authStatus === 'authorized' && (
                  <span className="px-1 py-0.2 rounded text-[9px] bg-emerald-50 border border-emerald-200 text-emerald-700 font-extrabold uppercase">
                    AUTH
                  </span>
                )}
                {adbConn.authStatus === 'unauthorized' && (
                  <span className="px-1 py-0.2 rounded text-[9px] bg-amber-50 border border-amber-200 text-amber-700 font-extrabold uppercase">
                    RSA PENDING
                  </span>
                )}
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isAdbActive}
                onClick={handleToggleAdb}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${
                  isAdbActive ? 'bg-emerald-500' : 'bg-slate-300'
                }`}
                title={`Click to ${isAdbActive ? 'disable' : 'enable'} USB Debugging specifically on ${selectedProfile.name}`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                    isAdbActive ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* FEATURE #1: NIST 800-88 REV. 1 CERTIFIED DATA SANITIZATION & CRYPTO-SHRED */}
            <button
              onClick={() => setIsNistModalOpen(true)}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all shadow-sm cursor-pointer bg-rose-600 hover:bg-rose-700 border-rose-600 text-white"
              title="NIST 800-88 Rev. 1 cryptographic data sanitization, KeyMint HAL shredding, and ISO compliance certificate"
            >
              <Trash2 className="w-3.5 h-3.5 text-white" />
              <span>NIST 800-88 Crypto-Wipe</span>
              <span className="px-1.5 py-0.2 rounded text-[9px] uppercase font-mono bg-white/20 text-white font-extrabold tracking-wider">
                CERTIFIED
              </span>
            </button>

            <button
              onClick={() => setIsMdmModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-800"
              title="Zero-Touch MDM Enrollment for Microsoft Intune, Samsung Knox Manage, and corporate Wi-Fi pre-staging"
            >
              <Building2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>MDM Pre-Stager</span>
            </button>

            <button
              onClick={() => setIsPartsModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800"
              title="OEM hardware part serialization and aftermarket screen/battery detection"
            >
              <Cpu className="w-3.5 h-3.5 text-emerald-600" />
              <span>OEM Parts Authenticity</span>
            </button>

            <button
              onClick={() => setIsChargingModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800"
              title="Real-time VBUS wattage curve, PPS 45W handshake, and CC pin hardware triage"
            >
              <BatteryCharging className="w-3.5 h-3.5 text-amber-600" />
              <span>USB-PD Analyzer</span>
            </button>

            <button
              onClick={() => setIsApkModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-purple-50 hover:bg-purple-100 border-purple-200 text-purple-800"
              title="Deploy multi-split enterprise APK bundles with automated pm grant runtime permissions"
            >
              <Layers className="w-3.5 h-3.5 text-purple-600" />
              <span>Bulk APK Sideload</span>
            </button>

            <button
              onClick={() => setIsCrashModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-800"
              title="Ingest /sys/fs/pstore/console-ramoops and tombstones for intermittent crash detection"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
              <span>Crash Blackbox</span>
            </button>

            <button
              onClick={() => setIsApnModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-cyan-50 hover:bg-cyan-100 border-cyan-200 text-cyan-800"
              title="Inject MVNO and private 5G CBRS access point names into telephony database"
            >
              <Radio className="w-3.5 h-3.5 text-cyan-600" />
              <span>Carrier APN</span>
            </button>

            <button
              onClick={() => setIsFleetSettingsModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-800"
              title="1-click 0.5x animation scale, stay-on USB, and display density standardization"
            >
              <Sliders className="w-3.5 h-3.5 text-blue-600" />
              <span>Fleet UX Tuning</span>
            </button>

            <button
              onClick={() => setIsEsimModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-cyan-50 hover:bg-cyan-100 border-cyan-200 text-cyan-800"
              title="Deploy eSIM activation profiles via OMAPI eUICC without physical QR scanning"
            >
              <Radio className="w-3.5 h-3.5 text-cyan-600" />
              <span>Fleet eSIM</span>
            </button>

            <button
              onClick={() => setIsBlacklistModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800"
              title="Audit IMEI across GSMA global blacklist, carrier debt, and FRP lock registry"
            >
              <DollarSign className="w-3.5 h-3.5 text-emerald-600" />
              <span>GSMA Cleanliness</span>
            </button>

            <button
              onClick={() => setIsQcModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-purple-50 hover:bg-purple-100 border-purple-200 text-purple-800"
              title="64-tile touchscreen digitizer, RGB OLED burn-in, stereo sweep, and sensor triage"
            >
              <Gauge className="w-3.5 h-3.5 text-purple-600" />
              <span>30-Point QC Suite</span>
            </button>

            <button
              onClick={() => setIsDriverModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800"
              title="1-click Linux Bash udev rules installer and kernel serial lock resolver"
            >
              <Zap className="w-3.5 h-3.5 text-amber-600" />
              <span>Linux udev &amp; USB Assistant</span>
            </button>

            <button
              onClick={() => setIsCertModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-700"
              title="Generate printable ISO/IEC grading certificate for Amazon Renewed and BackMarket"
            >
              <Award className="w-3.5 h-3.5 text-blue-600" />
              <span>Inspection Certificate</span>
            </button>

            <button
              onClick={() => setIsLabelModalOpen(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer bg-white hover:bg-slate-50 border-slate-200 text-slate-700"
              title="Generate printable thermal barcode sticker for this device"
            >
              <Printer className="w-3.5 h-3.5 text-blue-600" />
              <span>Print Asset Label</span>
            </button>

            <button
              onClick={handleAutoRepair}
              disabled={adbConn.isRepairing}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer ${
                adbConn.isRepairing
                  ? 'bg-amber-50 text-amber-700 border-amber-300 cursor-wait'
                  : 'bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700'
              }`}
              title="Runs sequence to kill existing ADB server, flush USB cache, and restart daemon to restore authorization state"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${adbConn.isRepairing ? 'animate-spin text-amber-600' : 'text-indigo-600'}`} />
              <span>{adbConn.isRepairing ? (adbConn.repairStep ? adbConn.repairStep.slice(0, 24) + '...' : 'Repairing ADB...') : 'Auto-Repair Connection'}</span>
            </button>
          </div>
        </div>

        {/* Sub-Tabs Navigation */}
        <div className="mt-5 pt-4 border-t border-slate-200 flex items-center gap-2 overflow-x-auto scrollbar-none text-xs">
          <button
            onClick={() => setActiveSubTab('csc')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'csc'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Samsung CSC Changer</span>
          </button>

          <button
            onClick={() => setActiveSubTab('fastboot')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'fastboot'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Fastboot Partition Flasher</span>
            <span className={`ml-1 px-1.5 py-0.2 rounded text-[9px] uppercase font-mono font-bold ${
              activeSubTab === 'fastboot' ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-700 border border-amber-200'
            }`}>
              BOOTLOADER
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('edl')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'edl'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Qualcomm EDL 9008 Client</span>
            <span className={`ml-1 px-1.5 py-0.2 rounded text-[9px] uppercase font-mono font-bold ${
              activeSubTab === 'edl' ? 'bg-white/20 text-white' : 'bg-rose-50 text-rose-700 border border-rose-200'
            }`}>
              UNBRICK
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('battery')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'battery'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Battery className="w-3.5 h-3.5" />
            <span>Battery Health &amp; Cycles</span>
          </button>

          <button
            onClick={() => setActiveSubTab('reboot')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'reboot'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>1-Click Reboot Hub</span>
          </button>

          <button
            onClick={() => setActiveSubTab('debloat')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'debloat'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Carrier Debloater</span>
          </button>

          <button
            onClick={() => setActiveSubTab('triage')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'triage'
                ? 'bg-cyan-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>MTP &amp; AT Diagnostic</span>
            <span className={`ml-1 px-1.5 py-0.2 rounded text-[9px] uppercase font-mono ${
              activeSubTab === 'triage'
                ? 'bg-white/20 text-white'
                : adbConn.authStatus === 'authorized'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-amber-50 text-amber-700 border border-amber-200'
            }`}>
              {adbConn.isPortListening ? `:${adbConn.port}` : 'CLOSED'}
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('batch')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'batch'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Batch Hub (1-16 Slots)</span>
            <span className={`ml-1 px-1.5 py-0.2 rounded text-[9px] uppercase font-mono font-bold ${
              activeSubTab === 'batch' ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
            }`}>
              MULTI-PORT
            </span>
          </button>

          <button
            onClick={() => setActiveSubTab('ota')}
            className={`px-3.5 py-2 rounded-xl font-bold transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeSubTab === 'ota'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>OTA Update Lock</span>
          </button>
        </div>
      </div>

      {/* FEATURE: WEBUSB FASTBOOT PARTITION & ROM FLASHER */}
      {activeSubTab === 'fastboot' && (
        <FastbootFlasherView
          selectedProfile={selectedProfile}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* FEATURE: QUALCOMM 9008 EDL SAHARA & FIREHOSE UNBRICK CLIENT */}
      {activeSubTab === 'edl' && (
        <QualcommEdlClientView
          selectedProfile={selectedProfile}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* FEATURE 1: SAMSUNG CSC CHANGER (ZERO-WIPE CARRIER SWITCHER) */}
      {activeSubTab === 'csc' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">
                    Samsung Carrier Sales Code (CSC) Switcher
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                    No Data Wipe
                  </span>
                </div>
                <p className="text-xs mt-1 text-slate-600">
                  Change the active carrier firmware profile via Samsung Modem AT commands (<code className="font-mono text-blue-700">AT+PRECONFG</code>) without wiping user data or tripping Knox.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <div className="px-3 py-1.5 rounded-xl border text-xs font-mono bg-slate-50 border-slate-200 text-slate-700">
                  Current CSC: <strong className="text-amber-700">{currentDeviceCsc}</strong>
                </div>
                <button
                  onClick={handleApplyCsc}
                  disabled={cscOperationProgress !== null}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center gap-2 cursor-pointer"
                >
                  <Radio className={`w-3.5 h-3.5 ${cscOperationProgress !== null ? 'animate-pulse' : ''}`} />
                  <span>{cscOperationProgress !== null ? 'Switching CSC...' : `Apply CSC: ${selectedCsc}`}</span>
                </button>
              </div>
            </div>

            {/* Progress Bar */}
            {cscOperationProgress !== null && (
              <div className="my-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="text-blue-700">Modem AT sequence executing...</span>
                  <span className="text-slate-900 font-bold">{cscOperationProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{ width: `${cscOperationProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* CSC Carrier Grid */}
            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {CSC_DATABASE.map((csc) => {
                const isSelected = selectedCsc === csc.code;
                const isCurrent = currentDeviceCsc === csc.code;

                return (
                  <div
                    key={csc.code}
                    onClick={() => setSelectedCsc(csc.code)}
                    className={`p-4 rounded-2xl border transition-all cursor-pointer text-xs relative ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50 shadow-sm ring-1 ring-blue-500/30'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md font-mono font-bold text-xs bg-blue-50 text-blue-700 border border-blue-200">
                          {csc.code}
                        </span>
                        <h4 className="font-bold text-slate-900">
                          {csc.name}
                        </h4>
                      </div>
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Active
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 text-[11px] text-slate-500">
                      Region: <span className="font-semibold text-slate-800">{csc.region}</span>
                    </div>

                    <ul className="mt-2 space-y-1 text-[11px] text-slate-600">
                      {csc.features.map((feat, idx) => (
                        <li key={idx} className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-3 pt-2 border-t border-slate-200 text-[10px] text-slate-500 flex items-center justify-between">
                      <span>{csc.recommendedFor}</span>
                      <span className="font-bold text-blue-600">Select</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* AT Command Stream Log */}
            {cscLog.length > 0 && (
              <div className="mt-5 p-4 rounded-2xl bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-1 text-slate-700">
                <div className="text-slate-500 text-[10px] uppercase font-bold tracking-wider mb-1">
                  Modem Serial AT Log:
                </div>
                {cscLog.map((log, idx) => (
                  <div key={idx} className="leading-relaxed">
                    {log}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* FEATURE 2: BATTERY HEALTH & CYCLE COUNTER (KERNEL DIAGNOSTIC) */}
      {activeSubTab === 'battery' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">
                    Hardware Battery Health &amp; Kernel Cycle Counter
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                    sec_battery Register
                  </span>
                </div>
                <p className="text-xs mt-1 text-slate-600">
                  Direct hardware readout of hidden charge cycles, ASOC capacity, and thermal degradation via <code className="font-mono text-blue-700">dumpsys battery</code> and <code className="font-mono text-blue-700">/sys/class/power_supply/battery</code>.
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  onClick={handleRefreshBattery}
                  disabled={isRefreshingBattery}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingBattery ? 'animate-spin' : ''}`} />
                  <span>Refresh Registers</span>
                </button>
              </div>
            </div>

            {/* Battery Highlight Cards */}
            <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-3.5">
              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">Lifetime Cycle Count</div>
                <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1 font-mono">
                  {batteryStats.cycleCount} <span className="text-xs font-normal text-slate-500">cycles</span>
                </div>
                <div className="text-[10px] text-emerald-700 mt-1 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>{batteryStats.cycleCount === 0 ? 'Awaiting probe' : batteryStats.cycleCount < 300 ? 'Sub-300: High Longevity' : 'Normal Wear'}</span>
                </div>
              </div>

              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">Health Rating (ASOC)</div>
                <div className="text-2xl sm:text-3xl font-extrabold text-emerald-700 mt-1 font-mono">
                  {batteryStats.healthPercent}%
                </div>
                <div className="text-[10px] text-slate-500 mt-1">
                  {batteryStats.grade}
                </div>
              </div>

              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">Capacity (Design vs Now)</div>
                <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 font-mono">
                  {batteryStats.currentCapacityMah} <span className="text-xs text-slate-500">/ {batteryStats.designCapacityMah} mAh</span>
                </div>
                <div className="text-[10px] text-slate-500 mt-1">
                  Wear: -{(batteryStats.designCapacityMah - batteryStats.currentCapacityMah)} mAh
                </div>
              </div>

              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200">
                <div className="text-[11px] text-slate-500 font-medium">Temperature &amp; Voltage</div>
                <div className="text-xl sm:text-2xl font-bold text-cyan-700 mt-1 font-mono">
                  {batteryStats.tempCelsius}°C <span className="text-xs text-slate-500">/ {batteryStats.voltageMv} mV</span>
                </div>
                <div className="text-[10px] text-emerald-700 mt-1">
                  Thermal State: {batteryStats.status}
                </div>
              </div>
            </div>

            {/* Detailed Kernel Dump Preview */}
            <div className="mt-5 p-4 rounded-2xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-700 space-y-2">
              <div className="flex items-center justify-between text-slate-500 text-[11px] pb-2 border-b border-slate-200">
                <span>Kernel Register Readout (`dumpsys battery`):</span>
                <button
                  onClick={() => handleCopy(rawBatteryDump || 'Not probed yet — click Refresh Registers', 'battery-dump')}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100 text-blue-700 text-[10px] flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'battery-dump' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>Copy Dump</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[11px] text-slate-600">
                <div><span className="text-slate-500">status:</span> {batteryStats.status}</div>
                <div><span className="text-slate-500">level:</span> {batteryStats.level}%</div>
                <div><span className="text-slate-500">voltage:</span> {batteryStats.voltageMv} mV</div>
                <div><span className="text-slate-500">temperature:</span> {batteryStats.tempCelsius}°C</div>
                <div><span className="text-slate-500">cycle_count:</span> <strong className="text-emerald-700">{batteryStats.cycleCount}</strong></div>
                <div><span className="text-slate-500">ASOC:</span> <strong className="text-emerald-700">{batteryStats.asoc}%</strong></div>
                <div><span className="text-slate-500">technology:</span> {batteryStats.technology}</div>
                <div><span className="text-slate-500">charge_full:</span> {batteryStats.currentCapacityMah} mAh</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FEATURE 3: 1-CLICK REBOOT HUB */}
      {activeSubTab === 'reboot' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900">
            <div className="pb-5 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  1-Click Hardware Mode Switcher &amp; Reboot Hub
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Instant Dispatch
                </span>
              </div>
              <p className="text-xs mt-1 text-slate-600">
                Reboot your device directly into specialized firmware modes without touching hardware volume/power buttons.
              </p>
            </div>

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {/* Samsung Download Mode */}
              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-blue-50 text-blue-700 border border-blue-200">
                      Odin Flashing
                    </span>
                    <Radio className="w-4 h-4 text-blue-600" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 mt-2">Samsung Download Mode</h4>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Reboots device into the official Samsung Odin flashing state to flash factory tar.md5 files.
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => handleExecuteReboot('Download Mode', 'adb reboot download')}
                    className="flex-1 py-1.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition cursor-pointer"
                  >
                    Reboot to Download
                  </button>
                  <button
                    onClick={() => handleCopy('adb reboot download', 'cmd-dl')}
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 text-xs border border-slate-200 cursor-pointer"
                    title="Copy ADB command"
                  >
                    {copiedKey === 'cmd-dl' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Recovery Mode */}
              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-purple-50 text-purple-700 border border-purple-200">
                      Stock Recovery
                    </span>
                    <ShieldCheck className="w-4 h-4 text-purple-600" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 mt-2">Recovery Mode</h4>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Enters stock Android Recovery for partition cache wipe, graphics test, or ADB sideload update.
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => handleExecuteReboot('Recovery Mode', 'adb reboot recovery')}
                    className="flex-1 py-1.5 px-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-sm transition cursor-pointer"
                  >
                    Reboot to Recovery
                  </button>
                  <button
                    onClick={() => handleCopy('adb reboot recovery', 'cmd-rec')}
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 text-xs border border-slate-200 cursor-pointer"
                  >
                    {copiedKey === 'cmd-rec' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Fastboot / Bootloader */}
              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-cyan-50 text-cyan-700 border border-cyan-200">
                      Pixel / Xiaomi / Moto
                    </span>
                    <Zap className="w-4 h-4 text-cyan-600" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 mt-2">Fastboot Bootloader</h4>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Enters low-level bootloader mode for fastboot flashing (`fastboot flash boot`, `fastboot oem`).
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => handleExecuteReboot('Fastboot Mode', 'adb reboot bootloader')}
                    className="flex-1 py-1.5 px-3 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white font-bold text-xs shadow-sm transition cursor-pointer"
                  >
                    Reboot to Bootloader
                  </button>
                  <button
                    onClick={() => handleCopy('adb reboot bootloader', 'cmd-fb')}
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 text-xs border border-slate-200 cursor-pointer"
                  >
                    {copiedKey === 'cmd-fb' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Fastbootd */}
              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Android 10+
                    </span>
                    <Layers className="w-4 h-4 text-emerald-600" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 mt-2">Fastbootd (Userspace)</h4>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Userspace fastboot mode required for flashing dynamic partition logical blocks (system, product, vendor).
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => handleExecuteReboot('Fastbootd', 'adb reboot fastboot')}
                    className="flex-1 py-1.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition cursor-pointer"
                  >
                    Reboot to Fastbootd
                  </button>
                  <button
                    onClick={() => handleCopy('adb reboot fastboot', 'cmd-fbd')}
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 text-xs border border-slate-200 cursor-pointer"
                  >
                    {copiedKey === 'cmd-fbd' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Qualcomm EDL 9008 */}
              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-rose-50 text-rose-700 border border-rose-200">
                      Emergency Unbrick
                    </span>
                    <Flame className="w-4 h-4 text-rose-600" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 mt-2">Qualcomm EDL (9008)</h4>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Emergency Download mode for Qualcomm Snapdragon chipsets via Sahara / Firehose programmer.
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => handleExecuteReboot('EDL Mode', 'adb reboot edl')}
                    className="flex-1 py-1.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-sm transition cursor-pointer"
                  >
                    Reboot to EDL
                  </button>
                  <button
                    onClick={() => handleCopy('adb reboot edl', 'cmd-edl')}
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 text-xs border border-slate-200 cursor-pointer"
                  >
                    {copiedKey === 'cmd-edl' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Safe Mode */}
              <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-amber-50 text-amber-700 border border-amber-200">
                      Diagnostics
                    </span>
                    <ShieldCheck className="w-4 h-4 text-amber-600" />
                  </div>
                  <h4 className="text-sm font-bold text-slate-900 mt-2">Android Safe Mode</h4>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Boots standard OS with all 3rd-party installed packages disabled to triage system crashes.
                  </p>
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => handleExecuteReboot('Safe Mode', 'adb shell setprop persist.sys.safemode 1 && adb reboot')}
                    className="flex-1 py-1.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-sm transition cursor-pointer"
                  >
                    Reboot Safe Mode
                  </button>
                  <button
                    onClick={() => handleCopy('adb shell setprop persist.sys.safemode 1 && adb reboot', 'cmd-safe')}
                    className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 text-xs border border-slate-200 cursor-pointer"
                  >
                    {copiedKey === 'cmd-safe' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FEATURE 4: CARRIER BLOATWARE DEBLOATER */}
      {activeSubTab === 'debloat' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-slate-900">
                    Carrier Bloatware Permanent Purge (Zero-Restore)
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono bg-rose-600 text-white">
                    ZERO-RESTORE GUARANTEE
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono bg-rose-50 text-rose-700 border border-rose-200">
                    pm clear + pm uninstall --user 0
                  </span>
                </div>
                <p className="text-xs mt-1 text-slate-600">
                  Permanent, irreversible carrier package eradication. Wipes app data, destroys cache, and terminates carrier auto-provisioning hooks. No restore or rollback possible.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={handleExecuteDebloat}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Permanently Purge {activePreset.packages.filter(p => p.enabled && !p.isUninstalled).length} Packages (Zero-Restore)</span>
                </button>
              </div>
            </div>

            {/* Zero-Restore Policy Banner */}
            <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between text-xs text-rose-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  <strong>Zero-Restore Policy:</strong> Unlike temporary disabling, this permanently destroys the package data without retention flags (<code>no -k</code>). Carriers cannot auto-reinstall upon SIM swap or reboot.
                </span>
              </div>
              <span className="font-mono text-[10px] font-bold bg-white px-2 py-0.5 rounded border border-rose-200 text-rose-700">
                IRREVERSIBLE
              </span>
            </div>

            {debloatStatusMessage && (
              <div className="mt-3 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{debloatStatusMessage}</span>
              </div>
            )}

            {/* Carrier Preset Selector */}
            <div className="mt-5 flex items-center gap-2 overflow-x-auto pb-1 text-xs">
              {debloatPresets.map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => setActivePresetId(preset.id)}
                  className={`px-3.5 py-1.5 rounded-xl font-bold whitespace-nowrap transition cursor-pointer border ${
                    activePresetId === preset.id
                      ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>{preset.name}</span>
                  <span className="ml-1.5 opacity-70">({preset.packages.length})</span>
                </button>
              ))}
            </div>

            {/* Package Checklist */}
            <div className="mt-4 rounded-2xl border border-slate-200 overflow-hidden divide-y divide-slate-200 bg-white">
              {activePreset.packages.map((pkg) => (
                <div
                  key={pkg.name}
                  onClick={() => !pkg.isUninstalled && togglePackage(activePreset.id, pkg.name)}
                  className={`p-3.5 flex items-center justify-between gap-3 text-xs transition ${
                    pkg.isUninstalled
                      ? 'bg-rose-50/60 opacity-75 cursor-not-allowed'
                      : 'hover:bg-slate-50 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={pkg.isUninstalled || pkg.enabled}
                      disabled={pkg.isUninstalled}
                      onChange={() => {}}
                      className="w-4 h-4 rounded text-rose-600 focus:ring-0 cursor-pointer disabled:opacity-50"
                    />
                    <div>
                      <div className={`font-mono font-semibold text-[11px] ${
                        pkg.isUninstalled ? 'line-through text-rose-700' : 'text-slate-900'
                      }`}>
                        {pkg.name}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        {pkg.desc}
                      </div>
                    </div>
                  </div>

                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                    pkg.isUninstalled
                      ? 'bg-rose-100 text-rose-700 border-rose-200 font-bold'
                      : pkg.enabled
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}>
                    {pkg.isUninstalled ? 'PURGED (ZERO-RESTORE)' : pkg.enabled ? 'Marked for Purge' : 'Retained'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* FEATURE 5: MTP / AT DIAGNOSTIC & REAL-TIME ADB MONITORING DASHBOARD */}
      {activeSubTab === 'triage' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900">
            {/* Header Banner with Real-Time Reactive Badge */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base sm:text-lg font-bold text-slate-900">
                    Hardware Diagnostics &amp; Real-Time ADB Monitor
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono bg-cyan-50 text-cyan-700 border border-cyan-200">
                    Live Telemetry
                  </span>
                </div>
                <p className="text-xs mt-1 text-slate-600">
                  Real-time ADB port listener, connection heartbeat, RSA 2048-bit key authority, and low-level hardware registers.
                </p>
              </div>

              {/* Prominent Reactive Badge */}
              <div className="flex items-center gap-3">
                <div className={`px-4 py-2 rounded-2xl border flex items-center gap-3 shadow-xs transition-all ${
                  adbConn.authStatus === 'authorized'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : adbConn.authStatus === 'unauthorized'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : adbConn.authStatus === 'authorizing'
                    ? 'bg-cyan-50 border-cyan-200 text-cyan-800'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}>
                  <span className="relative flex h-3 w-3">
                    {adbConn.authStatus === 'authorized' && (
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    )}
                    {adbConn.authStatus === 'unauthorized' && (
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                    )}
                    {adbConn.authStatus === 'authorizing' && (
                      <span className="animate-spin absolute inline-flex h-full w-full rounded-full border border-cyan-500 border-t-transparent" />
                    )}
                    <span className={`relative inline-flex rounded-full h-3 w-3 ${
                      adbConn.authStatus === 'authorized'
                        ? 'bg-emerald-500'
                        : adbConn.authStatus === 'unauthorized'
                        ? 'bg-amber-500'
                        : adbConn.authStatus === 'authorizing'
                        ? 'bg-cyan-500'
                        : 'bg-rose-500'
                    }`} />
                  </span>

                  <div className="font-mono text-left">
                    <div className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">
                      Connection State
                    </div>
                    <div className="text-xs font-extrabold flex items-center gap-1.5">
                      <span>
                        {adbConn.authStatus === 'authorized'
                          ? `PORT ${adbConn.port} · CONNECTED & AUTHORIZED`
                          : adbConn.authStatus === 'unauthorized'
                          ? `PORT ${adbConn.port} · CONNECTED · UNAUTHORIZED`
                          : adbConn.authStatus === 'authorizing'
                          ? `PORT ${adbConn.port} · VERIFYING RSA KEY...`
                          : 'PORT CLOSED · OFFLINE'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleAutoRepair}
                  disabled={adbConn.isRepairing}
                  className={`px-4 py-2 rounded-2xl border font-bold text-xs flex items-center gap-2 shadow-xs transition-all cursor-pointer ${
                    adbConn.isRepairing
                      ? 'bg-amber-50 border-amber-300 text-amber-800 animate-pulse'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white border-transparent'
                  }`}
                  title="Auto-repair: kills existing ADB server, flushes USB cache, and restarts daemon"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${adbConn.isRepairing ? 'animate-spin' : ''}`} />
                  <span>{adbConn.isRepairing ? (adbConn.repairStep ? adbConn.repairStep.slice(0, 22) + '...' : 'Repairing...') : 'Auto-Repair Connection'}</span>
                </button>

                <button
                  onClick={() => setIsLabelModalOpen(true)}
                  className="px-3.5 py-2 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                  title="Generate printable thermal barcode label"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Print Asset Label</span>
                </button>
              </div>
            </div>

            {/* Auto-Repair In-Progress & Result Banner */}
            {(adbConn.isRepairing || repairStatusMessage) && (
              <div className={`mt-4 p-4 rounded-2xl border transition-all text-xs font-mono ${
                adbConn.isRepairing
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <RefreshCw className={`w-4 h-4 ${adbConn.isRepairing ? 'animate-spin text-amber-600' : 'text-emerald-600'}`} />
                    <span className="font-bold">
                      {adbConn.isRepairing ? 'Running Auto-Repair Connection Routine...' : 'Auto-Repair Check Complete'}
                    </span>
                  </div>
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                    {adbConn.isRepairing ? 'Active' : 'Completed'}
                  </span>
                </div>
                <div className="mt-2 text-[11px] text-slate-700">
                  {repairStatusMessage || adbConn.repairStep}
                </div>
              </div>
            )}

            {/* REAL-TIME ADB MONITORING DASHBOARD (4-Card Metric Grid) */}
            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 font-mono text-xs">
                {/* Metric 1 */}
                <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 uppercase">
                    <span className="flex items-center gap-1.5 font-bold">
                      <Cable className="w-3.5 h-3.5 text-cyan-600" />
                      Active ADB Port
                    </span>
                    <div className="flex items-center gap-1">
                      {adbConn.port !== 5555 && (
                        <button
                          onClick={adbConn.resetToStandardPort}
                          className="text-[9px] text-slate-500 hover:text-slate-900 underline cursor-pointer"
                          title="Reset to standard AOSP port 5555"
                        >
                          Reset 5555
                        </button>
                      )}
                      <button
                        onClick={adbConn.rotatePort}
                        disabled={!isAdbActive}
                        className="text-cyan-700 hover:text-cyan-800 disabled:opacity-40 flex items-center gap-0.5 cursor-pointer text-[9px] font-bold ml-1"
                        title="Rotate to dynamic ephemeral loopback port"
                      >
                        <RefreshCw className="w-2.5 h-2.5" />
                        <span>Rotate</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="text-2xl font-black text-cyan-700 flex items-baseline gap-2">
                      <span>{adbConn.isPortListening ? adbConn.port : 'CLOSED'}</span>
                      <span className="text-[10px] text-slate-500 font-normal">
                        {adbConn.isPortListening ? '(LISTENING)' : '(INACTIVE)'}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-1 truncate">
                      {adbConn.isPortListening ? `127.0.0.1:${adbConn.port} · ${adbConn.transportType}` : 'No TCP daemon bound'}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
                    <span>Daemon PID:</span>
                    <span className="font-bold text-slate-800 font-mono">#{adbConn.daemonPid || 'N/A'}</span>
                  </div>
                </div>

                {/* Metric 2 */}
                <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 uppercase">
                    <span className="flex items-center gap-1.5 font-bold">
                      <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                      Device Connection
                    </span>
                    <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase ${
                      adbConn.connectionStatus === 'connected'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : adbConn.connectionStatus === 'handshake'
                        ? 'bg-cyan-50 text-cyan-700 border border-cyan-200'
                        : adbConn.connectionStatus === 'unauthorized'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-slate-200 text-slate-600'
                    }`}>
                      {adbConn.connectionStatus}
                    </span>
                  </div>

                  <div>
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <span className={adbConn.connectionStatus === 'connected' ? 'text-emerald-600' : 'text-slate-400'}>●</span>
                      <span>{adbConn.connectionStatus === 'connected' ? 'WebUSB Bulk Transport' : 'Awaiting USB Device'}</span>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-1">
                      Endpoint: {adbConn.connectionString}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
                    <span>Transferred:</span>
                    <span className="font-bold text-cyan-700 font-mono">
                      {adbConn.packetsExchanged.toLocaleString()} ops
                    </span>
                  </div>
                </div>

                {/* Metric 3 */}
                <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 uppercase">
                    <span className="flex items-center gap-1.5 font-bold">
                      <Key className="w-3.5 h-3.5 text-amber-600" />
                      RSA Auth State
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={adbConn.authStatus === 'authorized' ? adbConn.revokeAuthorization : adbConn.grantAuthorization}
                        className={`text-[9px] font-bold cursor-pointer ${
                          adbConn.authStatus === 'authorized' ? 'text-amber-700 hover:text-amber-800' : 'text-emerald-700 hover:text-emerald-800'
                        }`}
                      >
                        {adbConn.authStatus === 'authorized' ? 'Disconnect' : 'Pair WebUSB'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`px-2.5 py-1 rounded-xl text-xs font-black uppercase tracking-wide border flex items-center gap-1.5 ${
                        adbConn.authStatus === 'authorized'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : adbConn.authStatus === 'unauthorized'
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-white text-slate-600 border-slate-200'
                      }`}>
                        {adbConn.authStatus === 'authorized' ? <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> : <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
                        <span>{adbConn.authStatus === 'authorized' ? 'AUTHORIZED' : 'UNAUTHORIZED'}</span>
                      </span>
                    </div>
                    <p className="text-[9px] text-slate-500 mt-1.5 font-mono truncate" title={adbConn.rsaKeyFingerprint}>
                      Key: {adbConn.rsaKeyFingerprint.slice(0, 24)}...
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
                    <span>Protocol:</span>
                    <span className="font-bold text-slate-700 font-mono">ADB v1.0.41 (rev 41)</span>
                  </div>
                </div>

                {/* Metric 4 */}
                <div className="p-4 rounded-2xl border bg-slate-50 border-slate-200 flex flex-col justify-between space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 uppercase">
                    <span className="flex items-center gap-1.5 font-bold">
                      <Activity className="w-3.5 h-3.5 text-emerald-600" />
                      Stream Heartbeat
                    </span>
                    <span className="text-[9px] text-slate-500">USB Direct</span>
                  </div>

                  <div>
                    <div className="text-2xl font-black text-emerald-700 flex items-baseline gap-1.5">
                      <span>{adbConn.isPortListening ? `${adbConn.pingLatencyMs}` : '0.0'}</span>
                      <span className="text-xs text-slate-500 font-normal">ms</span>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-1">
                      {adbConn.activeSockets} active TCP stream sockets
                    </p>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
                    <span>Global Flag:</span>
                    <span className={`font-bold font-mono ${isAdbActive ? 'text-emerald-700' : 'text-rose-700'}`}>
                      adb_enabled={isAdbActive ? '1' : '0'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Quick Terminal Shell Helper Commands */}
              <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-cyan-600" />
                  <span className="text-[11px] font-mono font-bold text-slate-700">Quick ADB Shell Snippets:</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => handleCopy(`adb connect ${adbConn.connectionString}`, 'cmd-adb-connect')}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-blue-700 font-mono text-[10px] border border-slate-200 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    {copiedKey === 'cmd-adb-connect' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>adb connect {adbConn.connectionString}</span>
                  </button>

                  <button
                    onClick={() => handleCopy(`adb devices -l`, 'cmd-adb-devices')}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-blue-700 font-mono text-[10px] border border-slate-200 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    {copiedKey === 'cmd-adb-devices' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>adb devices -l</span>
                  </button>

                  <button
                    onClick={() => handleCopy(`adb shell settings put global adb_enabled 1`, 'cmd-adb-flag')}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-blue-700 font-mono text-[10px] border border-slate-200 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    {copiedKey === 'cmd-adb-flag' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>adb_enabled 1</span>
                  </button>
                </div>
              </div>

              {/* OPTION A: HARDWARE KNOX WARRANTY FUSE & DUAL-SIM CARRIER LOCK READER */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                {/* Card A1 */}
                <div className="p-5 rounded-2xl border bg-slate-50 border-slate-200 space-y-3 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span className="font-bold text-slate-900">Knox Warranty Bit &amp; Bootloader Fuse</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                      knoxWarrantyBit === '0x0'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : knoxWarrantyBit === '0x1'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-white text-slate-600 border border-slate-200'
                    }`}>
                      {knoxWarrantyBit === '0x0' ? 'KNOX 0x0 · INTACT' : knoxWarrantyBit === '0x1' ? 'KNOX 0x1 · TRIPPED' : 'UNPROBED'}
                    </span>
                  </div>

                  <div className="space-y-2 font-mono text-[11px]">
                    <div className="flex justify-between py-1 border-b border-slate-200">
                      <span className="text-slate-500">Hardware e-Fuse Status:</span>
                      <span className={`font-bold ${knoxWarrantyBit === '0x0' ? 'text-emerald-700' : knoxWarrantyBit === '0x1' ? 'text-rose-700' : 'text-slate-700'}`}>
                        ro.boot.warranty_bit = {knoxWarrantyBit}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-200">
                      <span className="text-slate-500">Bootloader Lock State:</span>
                      <span className="text-emerald-700 font-bold">ro.boot.flash.locked = {bootloaderLockProp}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-200">
                      <span className="text-slate-500">Verified Boot State:</span>
                      <span className="text-cyan-700 font-semibold">{verifiedBootProp}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-200 items-center">
                      <span className="text-slate-500">Knox Guard (KG) State:</span>
                      <div className="flex items-center gap-1.5">
                        <span className={`font-bold ${
                          kgState === 'COMPLETED' ? 'text-emerald-700' : kgState === 'PRENORMAL' ? 'text-amber-700' : kgState === 'LOCKED' ? 'text-rose-700' : 'text-slate-600'
                        }`}>
                          {kgState}
                        </span>
                        {(kgState === 'LOCKED' || kgState === 'PRENORMAL') && (
                          <button
                            onClick={handleUnenrollKg}
                            disabled={isUnenrollingKg}
                            className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-bold cursor-pointer transition-colors"
                          >
                            {isUnenrollingKg ? 'Sending...' : 'Send KG Unenroll'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-[10px]">
                    <button
                      onClick={handleReadHardwareSecurityProps}
                      className="px-2.5 py-1 rounded border border-cyan-200 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 font-mono cursor-pointer flex items-center gap-1"
                    >
                      <RefreshCw className="w-2.5 h-2.5" />
                      <span>Read Hardware Props (Live ADB)</span>
                    </button>
                  </div>
                </div>

                {/* Card A2 */}
                <div className="p-5 rounded-2xl border bg-slate-50 border-slate-200 space-y-3 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                    <div className="flex items-center gap-2">
                      <Radio className="w-4 h-4 text-blue-600" />
                      <span className="font-bold text-slate-900">Dual-SIM &amp; Carrier Subsidy Lock Matrix</span>
                    </div>
                    <button
                      onClick={handleRefreshSim}
                      disabled={isRefreshingSim}
                      className="px-2 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100 text-blue-700 text-[10px] font-mono flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-2.5 h-2.5 ${isRefreshingSim ? 'animate-spin' : ''}`} />
                      <span>{isRefreshingSim ? 'Querying...' : 'Query Telephony'}</span>
                    </button>
                  </div>

                  {/* Slot 1 */}
                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1 font-mono text-[11px]">
                    <div className="flex items-center justify-between text-slate-800 font-bold">
                      <span>Slot 1: {simSlots.slot1.type}</span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {simSlots.slot1.subsidyLock}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500 text-[10px]">
                      <span>IMEI 1:</span>
                      <span className="text-slate-900 font-semibold">{simSlots.slot1.imei}</span>
                    </div>
                    <div className="flex justify-between text-slate-500 text-[10px]">
                      <span>Network / MCC-MNC:</span>
                      <span className="text-blue-700">{simSlots.slot1.carrier} ({simSlots.slot1.operatorMccMnc})</span>
                    </div>
                  </div>

                  {/* Slot 2 */}
                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1 font-mono text-[11px]">
                    <div className="flex items-center justify-between text-slate-800 font-bold">
                      <span>Slot 2: {simSlots.slot2.type}</span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {simSlots.slot2.subsidyLock}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500 text-[10px]">
                      <span>IMEI 2:</span>
                      <span className="text-slate-900 font-semibold">{simSlots.slot2.imei}</span>
                    </div>
                    <div className="flex justify-between text-slate-500 text-[10px]">
                      <span>eUICC EID:</span>
                      <span className="text-slate-700 truncate max-w-[180px]">{simSlots.slot2.eid}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1 text-[10px] text-slate-500">
                    <span className="text-emerald-700 font-bold">Live OMAPI &amp; Telephony Query</span>
                    <button
                      onClick={() => setIsLabelModalOpen(true)}
                      className="text-blue-600 hover:text-blue-700 underline font-mono cursor-pointer"
                    >
                      Print Label with IMEIs →
                    </button>
                  </div>
                </div>
              </div>

              {/* INTERACTIVE DIRECT MODEM AT COMMAND CONSOLE */}
              <div className="p-5 rounded-2xl border bg-slate-50 border-slate-200 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-cyan-600" />
                    <div>
                      <span className="font-bold text-slate-900">Direct Modem AT Command Console</span>
                      <span className="ml-2 px-1.5 py-0.2 rounded text-[9px] font-mono bg-cyan-50 text-cyan-700 border border-cyan-200 uppercase">
                        WebSerial 115200 Baud
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-slate-500">
                    {hardwareError && (
                      <span className="text-rose-700 font-mono">{hardwareError}</span>
                    )}
                    <button
                      type="button"
                      onClick={handleConnectSerialModem}
                      className={`px-2.5 py-1 rounded font-mono text-[10px] font-bold cursor-pointer border ${
                        isSerialConnected
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-cyan-600 hover:bg-cyan-700 border-cyan-600 text-white'
                      }`}
                    >
                      {isSerialConnected ? 'WebSerial COM Connected' : 'Connect Serial Modem'}
                    </button>
                  </div>
                </div>

                {/* Quick Forensic AT Command Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-slate-500 uppercase font-mono mr-1">Quick AT:</span>
                  {[
                    { label: 'AT (Handshake)', cmd: 'AT' },
                    { label: 'Device Info', cmd: 'AT+DEVCONINFO' },
                    { label: 'CSC Sales Code', cmd: 'AT+PRECONFG?' },
                    { label: 'SIM Subsidy Lock', cmd: 'AT+CLCK="PN",2' },
                    { label: 'Knox & KG Audit', cmd: 'AT+KNOXSTATE?' },
                    { label: 'Battery Registers', cmd: 'AT+BATGETLEVEL?' },
                    { label: 'Firmware Version', cmd: 'AT+VERSNAME' },
                    { label: 'Factory Status', cmd: 'AT+FACTORST=0' }
                  ].map((chip) => (
                    <button
                      key={chip.cmd}
                      type="button"
                      onClick={() => handleSendAtCommand(chip.cmd)}
                      disabled={isExecutingAt}
                      className="px-2 py-0.5 rounded bg-white hover:bg-slate-100 text-blue-700 font-mono text-[10px] border border-slate-200 transition-colors cursor-pointer"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                {/* Serial Terminal Display */}
                <div className="p-3 bg-white border border-slate-200 rounded-xl font-mono text-[11px] space-y-1.5 max-h-48 overflow-y-auto scrollbar-thin">
                  {atConsoleHistory.length === 0 ? (
                    <div className="text-slate-500 text-[10px]">
                      Connect a WebSerial modem COM port and select a command chip above.
                    </div>
                  ) : (
                    atConsoleHistory.map((item, idx) => (
                      <div key={idx} className="space-y-0.5">
                        <div className="flex items-center gap-2 text-slate-500 text-[10px]">
                          <span>[{item.timestamp}]</span>
                          <span className="text-blue-700 font-bold">&gt; {item.cmd}</span>
                        </div>
                        <pre className="text-emerald-700 whitespace-pre-wrap pl-3 font-mono text-[10px] leading-tight">
                          {item.response}
                        </pre>
                      </div>
                    ))
                  )}
                  {isExecutingAt && (
                    <div className="text-amber-700 text-[10px] flex items-center gap-1.5 animate-pulse pl-3">
                      <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                      <span>Transmitting bytes to modem baseband...</span>
                    </div>
                  )}
                </div>

                {/* Input Field with Send Button */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendAtCommand();
                  }}
                  className="flex items-center gap-2"
                >
                  <div className="relative flex-1">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none font-mono text-blue-700 text-xs font-bold">
                      AT
                    </span>
                    <input
                      type="text"
                      value={atCommandInput}
                      onChange={(e) => setAtCommandInput(e.target.value)}
                      placeholder="+DEVCONINFO, +PRECONFG?, +CLCK=..."
                      className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-900 font-mono text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isExecutingAt || !atCommandInput.trim()}
                    className="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-700 disabled:bg-slate-300 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <span>Transmit</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>

              {/* Secret Code Quick Dialers */}
              <div className="p-5 rounded-2xl border bg-slate-50 border-slate-200 space-y-3 text-xs">
                <div className="pb-2 border-b border-slate-200">
                  <span className="font-bold text-slate-900">Samsung Hidden Dial Codes</span>
                  <p className="text-[10px] text-slate-500 mt-0.5">Quick triggers for hardware test screens in the stock phone dialer:</p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <code className="text-blue-700 font-bold">*#0*#</code>
                      <button
                        onClick={() => handleCopy('*#0*#', 'dial-test')}
                        className="text-[10px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        {copiedKey === 'dial-test' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                    <div className="text-[10px] text-slate-500">Hardware Test Menu</div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <code className="text-blue-700 font-bold">*#0808#</code>
                      <button
                        onClick={() => handleCopy('*#0808#', 'dial-usb')}
                        className="text-[10px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        {copiedKey === 'dial-usb' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                    <div className="text-[10px] text-slate-500">USB Mode / DM+MODEM</div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <code className="text-blue-700 font-bold">*#9900#</code>
                      <button
                        onClick={() => handleCopy('*#9900#', 'dial-dump')}
                        className="text-[10px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        {copiedKey === 'dial-dump' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                    <div className="text-[10px] text-slate-500">SysDump Logcat Cleaner</div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <code className="text-blue-700 font-bold">*#1234#</code>
                      <button
                        onClick={() => handleCopy('*#1234#', 'dial-ver')}
                        className="text-[10px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        {copiedKey === 'dial-ver' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      </button>
                    </div>
                    <div className="text-[10px] text-slate-500">PDA / CSC Version</div>
                  </div>
                </div>
              </div>

              {/* Samsung *#0808# USBSettings Composition & Linux Protocol Matrix */}
              <div className="p-5 rounded-2xl border bg-slate-50 border-slate-200 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div>
                    <span className="font-bold text-slate-900">Samsung *#0808# USBSettings Composition Matrix</span>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Inspect DM (QCDM), RMNET (QMI), RNDIS, ADPL / ADPL(MDM), and QDSS CoreSight trace modes with Linux kernel commands:
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {SAMSUNG_USB_SETTINGS_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedUsbSettingsMode(m.id)}
                      className={`px-2 py-1.5 rounded-lg border text-left text-[10px] font-mono cursor-pointer transition-colors ${
                        selectedUsbSettingsMode === m.id
                          ? 'bg-slate-900 text-white border-slate-900 font-bold'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {(() => {
                  const activeMode =
                    SAMSUNG_USB_SETTINGS_MODES.find((m) => m.id === selectedUsbSettingsMode) ||
                    SAMSUNG_USB_SETTINGS_MODES[0];
                  return (
                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900">{activeMode.label}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(activeMode.linuxSetupScript, `ht-0808-${activeMode.id}`)}
                          className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[10px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === `ht-0808-${activeMode.id}` ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>Copy Linux Bash</span>
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-600">{activeMode.summary}</div>
                      <div className="text-[10px] font-mono text-slate-500">
                        Modules: {activeMode.linuxKernelModules.join(' · ')}
                      </div>
                      <pre className="p-2.5 rounded-lg bg-slate-950 text-slate-100 font-mono text-[10px] whitespace-pre-wrap break-words overflow-x-auto">
                        {activeMode.linuxSetupScript}
                      </pre>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FEATURE: MULTI-DEVICE CONCURRENT BATCH STAGING HUB */}
      {activeSubTab === 'batch' && (
        <BatchStagingHubView
          selectedProfile={selectedProfile}
          onLogTelemetry={onLogTelemetry}
          onOpenLabelModal={(_dev: HubSlotDevice) => {
            setIsLabelModalOpen(true);
          }}
        />
      )}

      {/* FEATURE 6: OTA SYSTEM UPDATE FREEZER */}
      {activeSubTab === 'ota' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm text-slate-900">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">
                    OTA System Firmware Update Lock
                  </h3>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase font-mono border ${
                    isOtaBlocked
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}>
                    {isOtaBlocked ? 'OTA Updates Blocked' : 'OTA Updates Allowed'}
                  </span>
                </div>
                <p className="text-xs mt-1 text-slate-600">
                  Freezes background SOAgent and Google update daemons to prevent devices from auto-updating and breaking enterprise staging compatibility.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={handleToggleOtaLock}
                  className={`px-4 py-2 font-bold text-xs rounded-xl shadow-sm transition-all flex items-center gap-2 cursor-pointer ${
                    isOtaBlocked
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-rose-600 hover:bg-rose-700 text-white'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{isOtaBlocked ? 'Enable OTA Daemons (Live ADB)' : 'Freeze OTA Daemons (Live ADB)'}</span>
                </button>
              </div>
            </div>

            {/* Frozen Services List */}
            <div className="mt-5 space-y-3">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Managed OTA System Daemons:
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-blue-700 font-bold">com.sec.android.soagent</span>
                    <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded border ${isOtaBlocked ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                      {isOtaBlocked ? 'DISABLED' : 'ACTIVE'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">Samsung Software Update client agent</div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-blue-700 font-bold">com.wssyncmldm</span>
                    <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded border ${isOtaBlocked ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                      {isOtaBlocked ? 'DISABLED' : 'ACTIVE'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">SyncML Device Management OTA daemon</div>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-blue-700 font-bold">SystemUpdateService</span>
                    <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded border ${isOtaBlocked ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                      {isOtaBlocked ? 'DISABLED' : 'ACTIVE'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">Google Play Services background OTA receiver</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <AssetLabelGeneratorModal
        isOpen={isLabelModalOpen}
        onClose={() => setIsLabelModalOpen(false)}
        profile={selectedProfile}
        batteryStats={{
          healthPercent: batteryStats.healthPercent,
          cycleCount: batteryStats.cycleCount,
          grade: batteryStats.grade
        }}
        currentCsc={currentDeviceCsc}
      />

      <RefurbisherCertificateModal
        isOpen={isCertModalOpen}
        onClose={() => setIsCertModalOpen(false)}
        selectedProfile={selectedProfile}
      />

      <NistDataErasureModal
        isOpen={isNistModalOpen}
        onClose={() => setIsNistModalOpen(false)}
        selectedProfile={selectedProfile}
      />

      <HardwareQcTestSuiteModal
        isOpen={isQcModalOpen}
        onClose={() => setIsQcModalOpen(false)}
        selectedProfile={selectedProfile}
      />

      <EnterpriseMdmProvisionerModal
        isOpen={isMdmModalOpen}
        onClose={() => setIsMdmModalOpen(false)}
        selectedProfile={selectedProfile}
      />

      <FleetEsimManagerModal
        isOpen={isEsimModalOpen}
        onClose={() => setIsEsimModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <ImeiBlacklistCheckerModal
        isOpen={isBlacklistModalOpen}
        onClose={() => setIsBlacklistModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <VirtualComDriverAutoInstallerModal
        isOpen={isDriverModalOpen}
        onClose={() => setIsDriverModalOpen(false)}
        onLogTelemetry={onLogTelemetry}
      />

      <OemPartsSerializationModal
        isOpen={isPartsModalOpen}
        onClose={() => setIsPartsModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <BulkApkSideloadModal
        isOpen={isApkModalOpen}
        onClose={() => setIsApkModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <UsbPdChargingAnalyzerModal
        isOpen={isChargingModalOpen}
        onClose={() => setIsChargingModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <CrashForensicBlackboxModal
        isOpen={isCrashModalOpen}
        onClose={() => setIsCrashModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <CarrierApnProvisionerModal
        isOpen={isApnModalOpen}
        onClose={() => setIsApnModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <FleetSettingsStandardizerModal
        isOpen={isFleetSettingsModalOpen}
        onClose={() => setIsFleetSettingsModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

    </div>
  );
};
