/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Building2,
  Zap,
  ShieldCheck,
  Cpu,
  Layers,
  Printer,
  QrCode,
  BatteryCharging,
  Activity,
  CheckCircle2,
  Clock,
  RotateCcw,
  SlidersHorizontal,
  Server,
  Usb,
  Radio,
  FileCode,
  Download,
  Search,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Sparkles,
  Smartphone,
  Globe,
  Sliders,
  ShieldAlert,
  Network,
  Gauge,
  Unlink
} from 'lucide-react';
import { OEMProfile, DeviceHardwareSpecs, CompatibilityReport, DeviceAdminState, DeviceDeveloperState, TelemetryEvent } from '../../types';
import { BatchStagingGrid } from '../BatchStagingGrid';
import { HardwareQcCertifierWorkbench } from '../HardwareQcCertifierWorkbench';
import { AssetLabelGeneratorModal } from '../AssetLabelGeneratorModal';
import { NistDataErasureModal } from '../NistDataErasureModal';
import { EnterpriseMdmProvisionerModal } from '../EnterpriseMdmProvisionerModal';
import { CarrierApnProvisionerModal } from '../CarrierApnProvisionerModal';
import { FleetEsimManagerModal } from '../FleetEsimManagerModal';
import { OemProfilesView } from '../OemProfilesView';
import { OemProfileExpansionModal } from '../OemProfileExpansionModal';
import { WarehouseAutoPermissonPolicyModal } from '../WarehouseAutoPermissonPolicyModal';
import { WindowsDriverAutoClaimModal } from '../WindowsDriverAutoClaimModal';
import { AppleIosForensicsModal } from '../AppleIosForensicsModal';
import { AppleItunesUnpairModal } from '../AppleItunesUnpairModal';
import { HardwareBootRomLabModal } from '../HardwareBootRomLabModal';
import { EnterpriseFleetOpsWorkbench } from '../EnterpriseFleetOpsWorkbench';
import { FutureProductionVelocityWorkbench } from '../FutureProductionVelocityWorkbench';
import { SiliconPulseExclusiveEngine } from '../SiliconPulseExclusiveEngine';
import { GoogleProvisionedErasureWorkbench } from '../GoogleProvisionedErasureWorkbench';

interface EnterpriseStagingAppProps {
  selectedProfile: OEMProfile;
  onSelectProfile: (profile: OEMProfile) => void;
  allOemProfiles: OEMProfile[];
  deviceSpecs: DeviceHardwareSpecs;
  isDeviceProvisioned: boolean;
  onExecuteSetupExit: (triggerSetupWizard: boolean) => void;
  stagingLatencyMs: number | null;
  timeSavedMinutes: number;
  totalStagedCount: number;
  onSwitchSuite: (suite: 'master_inhouse' | 'enterprise_staging' | 'forensic_analyst') => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
  embedded?: boolean;
}

export const EnterpriseStagingApp: React.FC<EnterpriseStagingAppProps> = ({
  selectedProfile,
  onSelectProfile,
  allOemProfiles,
  deviceSpecs,
  isDeviceProvisioned,
  onExecuteSetupExit,
  stagingLatencyMs,
  timeSavedMinutes,
  totalStagedCount,
  onSwitchSuite,
  onLogTelemetry,
  embedded = false,
}) => {
  const [depotTab, setDepotTab] = useState<
    'staging_hub' | 'it_admin_ops' | 'production_velocity' | 'batch_16port' | 'qc_battery' | 'nist_wipe' | 'thermal_labels' | 'mdm_esim' | 'oem_profiles' | 'wipe_entropy'
  >('staging_hub');
  const [operatorKioskMode, setOperatorKioskMode] = useState<boolean>(false);
  const [isNistModalOpen, setIsNistModalOpen] = useState<boolean>(false);
  const [isThermalLabelOpen, setIsThermalLabelOpen] = useState<boolean>(false);
  const [isMdmOpen, setIsMdmOpen] = useState<boolean>(false);
  const [isApnOpen, setIsApnOpen] = useState<boolean>(false);
  const [isEsimOpen, setIsEsimOpen] = useState<boolean>(false);
  const [isOemExpansionOpen, setIsOemExpansionOpen] = useState<boolean>(false);
  const [isWarehousePolicyOpen, setIsWarehousePolicyOpen] = useState<boolean>(false);
  const [isWindowsDriverFixOpen, setIsWindowsDriverFixOpen] = useState<boolean>(false);
  const [isAppleIosOpen, setIsAppleIosOpen] = useState<boolean>(false);
  const [isItunesUnpairOpen, setIsItunesUnpairOpen] = useState<boolean>(false);
  const [isBootRomLabOpen, setIsBootRomLabOpen] = useState<boolean>(false);

  return (
    <div className={embedded ? 'space-y-6 animate-in fade-in duration-200' : 'min-h-screen flex flex-col bg-slate-50 text-slate-900'}>
      {embedded ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
                Enterprise Depot Operations &amp; Fleet Velocity
              </div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                High-Volume Depot Staging, Velocity &amp; NIST Purge
              </h1>
            </div>
            <button
              type="button"
              onClick={() => setOperatorKioskMode(!operatorKioskMode)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer self-start md:self-auto ${
                operatorKioskMode
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{operatorKioskMode ? 'Kiosk Mode: ON' : 'Operator Kiosk Mode'}</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pt-3 border-t border-slate-100 text-xs font-semibold">
            {[
              { id: 'staging_hub', label: '1. Depot Staging', icon: Zap },
              { id: 'it_admin_ops', label: '2. IT Admin Ops', icon: Network },
              { id: 'production_velocity', label: '3. Velocity & Takt', icon: Gauge },
              { id: 'batch_16port', label: '4. 16-Port Hub', icon: Usb },
              { id: 'qc_battery', label: '5. 60s QC & Battery', icon: BatteryCharging },
              { id: 'nist_wipe', label: '6. NIST & ZTE Eraser', icon: ShieldCheck },
              { id: 'thermal_labels', label: '7. Thermal Labels', icon: Printer },
              { id: 'mdm_esim', label: '8. MDM & eSIM', icon: Radio },
              { id: 'oem_profiles', label: '9. OEM Matrix', icon: Globe },
              { id: 'wipe_entropy', label: '10. Wipe Entropy', icon: Activity },
            ].map((tab) => {
              const Icon = tab.icon;
              const isSelected = depotTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDepotTab(tab.id as any)}
                  className={`py-2 px-3 rounded-xl transition flex items-center gap-1.5 whitespace-nowrap cursor-pointer border ${
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </section>
      ) : (
        <>
          {/* Enterprise Depot Header Bar */}
          <header className="px-6 py-3.5 border-b sticky top-0 z-40 backdrop-blur-xl bg-white/95 border-slate-200 shadow-xs">
            <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Brand & Edition */}
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-600/20">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="font-extrabold text-base tracking-tight">PowerStage Depot™</h1>
                    <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                      Enterprise Fleet Edition
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono hidden sm:inline">
                      Target: FutureDial / Assurant Logistics
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    High-Volume Carrier Refurbishment, Live Hardware Staging &amp; NIST SP 800-88 Sanitization
                  </p>
                </div>
              </div>

              {/* Quick Controls & Suite Switcher */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setOperatorKioskMode(!operatorKioskMode)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                    operatorKioskMode
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>{operatorKioskMode ? 'Kiosk Mode: ON' : 'Operator Kiosk Mode'}</span>
                </button>

                {/* Suite Navigator Dropdown / Buttons */}
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-medium">
                  <button
                    onClick={() => onSwitchSuite('forensic_analyst')}
                    className="px-2.5 py-1 rounded-lg text-slate-600 hover:text-purple-700 hover:bg-white transition cursor-pointer flex items-center gap-1"
                    title="Switch to Forensics Edition for Cellebrite"
                  >
                    <span>Forensics App</span>
                  </button>
                  <button
                    onClick={() => onSwitchSuite('master_inhouse')}
                    className="px-2.5 py-1 rounded-lg text-slate-600 hover:text-blue-700 hover:bg-white transition cursor-pointer flex items-center gap-1"
                    title="Return to Full Master In-House Arsenal"
                  >
                    <span>Master Core</span>
                  </button>
                </div>
              </div>
            </div>
          </header>

          {/* Enterprise Tab Navigation */}
          <nav className="px-6 border-b text-xs font-semibold overflow-x-auto bg-white border-slate-200">
            <div className="max-w-7xl mx-auto flex items-center gap-1 py-1">
              {[
                { id: 'staging_hub', label: '1. Setup Wizard Staging Hub', icon: Zap },
                { id: 'it_admin_ops', label: '2. IT Admin Enrollment Ops', icon: Network },
                { id: 'production_velocity', label: '3. Production Velocity & Takt Engine', icon: Gauge },
                { id: 'batch_16port', label: '4. 16-Port Batch Fleet Hub', icon: Usb },
                { id: 'qc_battery', label: '5. 60s QC & Battery Certifier', icon: BatteryCharging },
                { id: 'nist_wipe', label: '6. NIST Wipe & Google ZTE Eraser', icon: ShieldCheck },
                { id: 'thermal_labels', label: '7. 2" Thermal Asset Labels', icon: Printer },
                { id: 'mdm_esim', label: '8. Zero-Touch MDM & eSIM', icon: Radio },
                { id: 'oem_profiles', label: '9. OEM Profile Matrix (21+)', icon: Globe },
                { id: 'wipe_entropy', label: '10. SiliconPulse Wipe Entropy', icon: Activity },
              ].map((tab) => {
                const Icon = tab.icon;
                const isSelected = depotTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setDepotTab(tab.id as any)}
                    className={`py-2.5 px-3.5 rounded-xl transition flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-xs font-bold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </>
      )}

      {/* Main Content Area */}
      <div className={embedded ? 'space-y-6' : 'flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6'}>
        {/* Operator Kiosk Banner (When in Warehouse Mode) */}
        {operatorKioskMode && (
          <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 text-emerald-800 font-bold">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span>Depot Kiosk Mode Active: Simplified 1-Click Technician Flow</span>
            </div>
            <div className="text-slate-600 font-mono">
              Auto-Flash ➔ Dismiss OOBE ➔ Zero KeyMint ➔ Print Label
            </div>
          </div>
        )}

        {/* TAB 1: STAGING HUB */}
        {depotTab === 'staging_hub' && (
          <div className="space-y-6">
            {/* Enterprise Hardware & Zero-Click Acceleration Toolbar */}
            <div className="p-4 rounded-2xl border flex flex-col md:flex-row items-center justify-between gap-3 text-xs bg-blue-50 border-blue-200">
              <div className="flex items-center gap-2.5">
                <span className="px-2 py-0.5 rounded-full font-mono font-bold bg-blue-100 text-blue-800 border border-blue-200 text-[10px]">
                  DEPOT OPTIMIZERS
                </span>
                <span className="text-slate-800 font-bold">Hardware &amp; Driver Tools:</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setIsWarehousePolicyOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>16-Port Zero-Click Policy</span>
                </button>

                <button
                  onClick={() => setIsWindowsDriverFixOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Linux USB udev Fix</span>
                </button>

                <button
                  onClick={() => setIsAppleIosOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Apple iOS Triage</span>
                </button>

                <button
                  onClick={() => setIsItunesUnpairOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>iTunes Unpair</span>
                </button>

                <button
                  onClick={() => setDepotTab('it_admin_ops')}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <Network className="w-3.5 h-3.5" />
                  <span>IT Admin Fleet Ops (NAC / Ghost-Lock / OTA)</span>
                </button>

                <button
                  onClick={() => setDepotTab('production_velocity')}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <Gauge className="w-3.5 h-3.5" />
                  <span>Production Velocity &amp; Takt Engine</span>
                </button>

                <button
                  onClick={() => setDepotTab('nist_wipe')}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Google ZTE &amp; NIST Wipe</span>
                </button>

                <button
                  onClick={() => setIsBootRomLabOpen(true)}
                  className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span>Silicon BootROM &amp; Glitch Lab</span>
                </button>
              </div>
            </div>

            {/* Top KPI Metrics for Warehouse Managers */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono">
              <div className="p-4 rounded-2xl border bg-white border-slate-200">
                <span className="text-slate-500 text-[11px] block">Measured Staging Latency:</span>
                <span className="text-xl font-extrabold text-emerald-700">
                  {stagingLatencyMs !== null ? `${stagingLatencyMs.toFixed(1)}ms` : 'Standby'}
                </span>
                <span className="text-[10px] text-slate-500 block mt-1">Live Hardware Telemetry</span>
              </div>

              <div className="p-4 rounded-2xl border bg-white border-slate-200">
                <span className="text-slate-500 text-[11px] block">Session Devices Staged:</span>
                <span className="text-xl font-extrabold text-blue-700">{totalStagedCount}</span>
                <span className="text-[10px] text-slate-500 block mt-1">Confirmed USB handoffs</span>
              </div>

              <div className="p-4 rounded-2xl border bg-white border-slate-200">
                <span className="text-slate-500 text-[11px] block">Session Time Saved:</span>
                <span className="text-xl font-extrabold text-purple-700">
                  {(timeSavedMinutes / 60).toFixed(1)} hrs
                </span>
                <span className="text-[10px] text-slate-500 block mt-1">{timeSavedMinutes} min logged</span>
              </div>

              <div className="p-4 rounded-2xl border bg-white border-slate-200">
                <span className="text-slate-500 text-[11px] block">NIST Purge Status:</span>
                <span className="text-xl font-extrabold text-cyan-700">KeyMint 4.0</span>
                <span className="text-[10px] text-slate-500 block mt-1">Knox Vault Sealed</span>
              </div>
            </div>

            {/* Main Stage Device Action Card */}
            <div className="p-6 sm:p-8 rounded-3xl border shadow-sm flex flex-col md:flex-row items-center justify-between gap-6 bg-white border-slate-200">
              <div className="space-y-3 max-w-xl">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-blue-50 text-blue-700 border border-blue-200">
                    Active Target: {selectedProfile.name}
                  </span>
                  <button
                    onClick={() => setIsOemExpansionOpen(true)}
                    className="text-xs text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Globe className="w-3 h-3" />
                    <span>Change Profile (21+ in Library)</span>
                  </button>
                </div>

                <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
                  Setup Wizard Completion &amp; Staging Engine
                </h2>

                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Connect any Android device over native WebUSB in Chrome. Executes intent-injections to terminate Google and Samsung OOBE setup wizards on hardware, provisions system settings, and launches directly into the home screen.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-2 text-xs font-mono">
                  <span className="flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" /> Primary Package: {selectedProfile.setupPackage}
                  </span>
                  <span className="text-slate-400">|</span>
                  <span className="text-slate-600">Launcher: {selectedProfile.launcherPackage}</span>
                </div>
              </div>

              {/* Action Big Button */}
              <div className="flex flex-col gap-3 w-full md:w-auto shrink-0">
                <button
                  onClick={() => onExecuteSetupExit(false)}
                  className="px-8 py-5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-base shadow-lg shadow-blue-600/20 flex items-center justify-center gap-3 transition cursor-pointer"
                >
                  <Zap className="w-6 h-6 fill-current text-amber-300" />
                  <span>Execute Hardware Staging (Dismiss Wizard)</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setIsNistModalOpen(true)}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>NIST SP 800-88 Purge</span>
                  </button>
                  <button
                    onClick={() => setIsThermalLabelOpen(true)}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    <Printer className="w-4 h-4 text-blue-600" />
                    <span>Print 2&quot; Label</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: IT ADMIN & FLEET ENROLLMENT OPS WORKBENCH */}
        {depotTab === 'it_admin_ops' && (
          <EnterpriseFleetOpsWorkbench
            selectedProfile={selectedProfile}
            onLogTelemetry={onLogTelemetry}
          />
        )}

        {/* TAB 3: NEXT-GEN PRODUCTION VELOCITY & TAKT-TIME ENGINE */}
        {depotTab === 'production_velocity' && (
          <FutureProductionVelocityWorkbench
            selectedProfile={selectedProfile}
            defaultDivision="enterprise_depot"
            onLogTelemetry={onLogTelemetry}
          />
        )}

        {/* TAB 4: 16-PORT BATCH FLEET HUB */}
        {depotTab === 'batch_16port' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">16-Port Concurrent USB Hub Staging Engine</h3>
                <p className="text-xs text-slate-600">Parallelized async WebUSB pipeline processing physical devices simultaneously</p>
              </div>
            </div>
            <BatchStagingGrid
              selectedProfile={selectedProfile}
              onLogTelemetry={onLogTelemetry}
            />
          </div>
        )}

        {/* TAB 3: 60S QC & BATTERY CERTIFIER */}
        {depotTab === 'qc_battery' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">60-Second Automated Hardware Quality Control</h3>
                <p className="text-xs text-slate-600">Kernel battery cycle prober, OLED dead-pixel checker, and multi-touch digitizer</p>
              </div>
            </div>
            <HardwareQcCertifierWorkbench />
          </div>
        )}

        {/* TAB 6: GOOGLE ZERO-TOUCH & NIST SP 800-88 ERASURE WORKBENCH */}
        {depotTab === 'nist_wipe' && (
          <GoogleProvisionedErasureWorkbench
            selectedProfile={selectedProfile}
            onLogTelemetry={onLogTelemetry}
            onOpenNistCertificateModal={() => setIsNistModalOpen(true)}
          />
        )}

        {/* TAB 5: THERMAL LABELS */}
        {depotTab === 'thermal_labels' && (
          <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4 text-center shadow-sm">
            <Printer className="w-12 h-12 mx-auto text-blue-600" />
            <h3 className="text-lg font-bold text-slate-900">2&quot; Continuous Thermal Barcode &amp; QR Asset Label Generator</h3>
            <p className="text-xs text-slate-600 max-w-lg mx-auto">
              Prints Zebra / Brother thermal roll labels with Code 128 barcodes, IMEI tags, battery health grading, and tamper-evident SHA-256 QR codes.
            </p>
            <button
              onClick={() => setIsThermalLabelOpen(true)}
              className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs cursor-pointer shadow-sm"
            >
              Open Thermal Label Generator
            </button>
          </div>
        )}

        {/* TAB 6: MDM & ESIM */}
        {depotTab === 'mdm_esim' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-3 shadow-sm">
              <Radio className="w-8 h-8 text-blue-600" />
              <h4 className="font-bold text-base text-slate-900">Enterprise MDM &amp; Zero-Touch Enrollment</h4>
              <p className="text-xs text-slate-600">Pre-provisions DPC device owners, Knox Mobile Enrollment, and corporate policy profiles.</p>
              <button
                onClick={() => setIsMdmOpen(true)}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs cursor-pointer"
              >
                Launch MDM Provisioner
              </button>
            </div>

            <div className="p-6 rounded-2xl border border-slate-200 bg-white space-y-3 shadow-sm">
              <Globe className="w-8 h-8 text-indigo-600" />
              <h4 className="font-bold text-base text-slate-900">GSMA Remote eSIM Profile Injection</h4>
              <p className="text-xs text-slate-600">Direct LPA profile activation and carrier APN settings standardization without QR scanning.</p>
              <div className="flex gap-2">
                <button
                  onClick={() => setIsEsimOpen(true)}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs cursor-pointer"
                >
                  Manage eSIMs
                </button>
                <button
                  onClick={() => setIsApnOpen(true)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-bold text-xs cursor-pointer"
                >
                  Configure APN
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 7: OEM PROFILES */}
        {depotTab === 'oem_profiles' && (
          <OemProfilesView
            selectedProfile={selectedProfile}
            onSelectProfile={onSelectProfile}
            allOemProfiles={allOemProfiles}
            onLogTelemetry={onLogTelemetry}
          />
        )}

        {/* TAB 10: SILICONPULSE EXCLUSIVE WIPE ENTROPY & MERKLE PROOF */}
        {depotTab === 'wipe_entropy' && (
          <SiliconPulseExclusiveEngine
            caseOrBatchId={`DEPOT-${selectedProfile.id.toUpperCase()}`}
            deviceModel={selectedProfile.name}
            onLogTelemetry={onLogTelemetry}
          />
        )}
      </div>

      {/* Nested Modals for Enterprise Tools */}
      <NistDataErasureModal
        isOpen={isNistModalOpen}
        onClose={() => setIsNistModalOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <AssetLabelGeneratorModal
        isOpen={isThermalLabelOpen}
        onClose={() => setIsThermalLabelOpen(false)}
        profile={selectedProfile}
      />

      <EnterpriseMdmProvisionerModal
        isOpen={isMdmOpen}
        onClose={() => setIsMdmOpen(false)}
        selectedProfile={selectedProfile}
      />

      <CarrierApnProvisionerModal
        isOpen={isApnOpen}
        onClose={() => setIsApnOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <FleetEsimManagerModal
        isOpen={isEsimOpen}
        onClose={() => setIsEsimOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <OemProfileExpansionModal
        isOpen={isOemExpansionOpen}
        onClose={() => setIsOemExpansionOpen(false)}
        selectedProfile={selectedProfile}
        onSelectProfile={onSelectProfile}
        onLogTelemetry={onLogTelemetry}
      />

      <WarehouseAutoPermissonPolicyModal
        isOpen={isWarehousePolicyOpen}
        onClose={() => setIsWarehousePolicyOpen(false)}
      />

      <WindowsDriverAutoClaimModal
        isOpen={isWindowsDriverFixOpen}
        onClose={() => setIsWindowsDriverFixOpen(false)}
        onLogTelemetry={onLogTelemetry}
      />

      <AppleIosForensicsModal
        isOpen={isAppleIosOpen}
        onClose={() => setIsAppleIosOpen(false)}
        onLogTelemetry={onLogTelemetry}
      />

      <AppleItunesUnpairModal
        isOpen={isItunesUnpairOpen}
        onClose={() => setIsItunesUnpairOpen(false)}
        onLogTelemetry={onLogTelemetry}
      />

      <HardwareBootRomLabModal
        isOpen={isBootRomLabOpen}
        onClose={() => setIsBootRomLabOpen(false)}
        selectedProfile={selectedProfile}
        onLogTelemetry={onLogTelemetry}
        onOpenDriverFix={() => {
          setIsBootRomLabOpen(false);
          setIsWindowsDriverFixOpen(true);
        }}
      />
    </div>
  );
};
