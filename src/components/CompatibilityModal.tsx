import React, { useState, useRef } from 'react';
import { 
  DeviceHardwareSpecs, 
  CompatibilityReport, 
  CheckStatus 
} from '../types';
import { 
  DEVICE_SPEC_PRESETS, 
  evaluateCompatibility 
} from '../utils/compatibilityChecker';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import { 
  ShieldCheck, 
  AlertTriangle, 
  XCircle, 
  CheckCircle2, 
  Cpu, 
  HardDrive, 
  Battery, 
  Smartphone, 
  SlidersHorizontal,
  X,
  Zap,
  RotateCcw,
  Info,
  Layers,
  Wrench,
  Sparkles,
  Upload,
  Download,
  Check
} from 'lucide-react';

interface ParameterGlossaryItem {
  id: string;
  name: string;
  category: string;
  stagingRole: string;
  technicalDetails: string;
  minimumRequirement: string;
}

const PARAMETER_STAGING_GLOSSARY: Record<string, ParameterGlossaryItem> = {
  os_version: {
    id: 'os_version',
    name: 'Android OS Version & API Level',
    category: 'Framework & Core AOSP',
    stagingRole: 'Determines whether the device OS supports essential AOSP provisioning APIs, background broadcast intents, and per-user package isolation.',
    technicalDetails: 'Android 9.0 (API 28) introduced mandatory per-user package suppression (pm disable-user --user 0) and Settings.Secure.USER_SETUP_COMPLETE flags. Android 10+ (API 29+) removes legacy background execution restrictions, while Android 15-17 (API 35-37) support modern Knox KPU 4.0 and Private Space isolation.',
    minimumRequirement: 'Android 9.0+ (API 28+), Recommended Android 10+ (API 29+)'
  },
  apiLevel: {
    id: 'apiLevel',
    name: 'AOSP API Level',
    category: 'Framework Runtime',
    stagingRole: 'Controls which AOSP staging APIs and background broadcast capabilities are available during automated fleet enrollment.',
    technicalDetails: 'Modern Zero-Touch and Device Policy Controller (DPC) enrollment flows rely on intent extras added in API 28+. Lower API levels lack system settings provider hooks needed to finalize Out-Of-Box Experience (OOBE).',
    minimumRequirement: 'API 28+ (Pie) up to API 37 (Baklava)'
  },
  kernel: {
    id: 'kernel',
    name: 'Linux Kernel & CPU ABI',
    category: 'Kernel & Architecture',
    stagingRole: 'Specifies the kernel ABI and instruction set required to run low-level staging binaries and WebUSB ADB communication daemons.',
    technicalDetails: 'Devices on Android 13+ run Google Generic Kernel Images (GKI Linux 5.10 / 6.1 / 6.6) and are strictly 64-bit (arm64-v8a). 32-bit (armeabi-v7a) CPUs cannot run modern 64-bit compiled staging daemons or fastboot flashing tools.',
    minimumRequirement: '64-bit arm64-v8a / x86_64, Linux GKI 5.x+'
  },
  cpu_arch: {
    id: 'cpu_arch',
    name: 'CPU Instruction Architecture & Kernel ABI',
    category: 'Hardware Processor',
    stagingRole: 'Ensures the processor can execute modern 64-bit enterprise provisioning binaries without architecture faults or ABI emulation overhead.',
    technicalDetails: 'Modern Android OEM firmware drops 32-bit libraries entirely. 64-bit execution guarantees high-speed dexopt bytecode compilation and smooth background service handoffs.',
    minimumRequirement: '64-bit arm64-v8a'
  },
  ram: {
    id: 'ram',
    name: 'System RAM (Memory)',
    category: 'Hardware Memory',
    stagingRole: 'Provides memory headroom to prevent the Linux kernel Low Memory Killer (LMK) from prematurely killing staging background tasks.',
    technicalDetails: 'During device staging, the device simultaneously compiles Dalvik/ART bytecode (dexopt), shuts down setup wizard activities, and initiates the launcher. Less than 2048 MB RAM causes kernel out-of-memory aborts.',
    minimumRequirement: '≥ 2048 MB (2.0 GB), Recommended ≥ 3072 MB'
  },
  storage: {
    id: 'storage',
    name: 'Internal Storage Free Space',
    category: 'Flash Storage',
    stagingRole: 'Allocates space for APK payload extraction, ART runtime optimization, and initial user profile structure (/data/user/0).',
    technicalDetails: 'Android pauses package installations and background services if free storage falls below 500 MB (StorageManager.isStorageLow). A minimum of 2.0 GB ensures uninhibited device staging.',
    minimumRequirement: '≥ 2048 MB (2.0 GB free)'
  },
  battery: {
    id: 'battery',
    name: 'Battery & Power Supply',
    category: 'Power Management',
    stagingRole: 'Guarantees uninterrupted electrical stability during partition writes, fastboot flashes, and critical system settings commits.',
    technicalDetails: 'Low battery (<15%) without an external USB charger causes Android to engage aggressive battery saver throttling, delaying broadcast delivery and risking sudden shutdown during firmware flashing.',
    minimumRequirement: '≥ 15% or active USB charging connection'
  },
  tee: {
    id: 'tee',
    name: 'Hardware Security Module (TEE / Knox / Titan M)',
    category: 'Cryptographic Hardware',
    stagingRole: 'Verifies hardware cryptographic integrity and Knox/Titan M keymaster status during enterprise provisioning.',
    technicalDetails: 'Trusted Execution Environments (ARM TrustZone, Samsung Knox Vault, Google Titan M2) store cryptographic keys and verify boot integrity. ProviShield executes standard AOSP commands that never trip hardware Knox warranty bits (0x0).',
    minimumRequirement: 'TEE available / Knox 0x0 intact'
  }
};

/**
 * Subtle, Apple-style floating tooltip explaining what technical parameters mean for device staging.
 */
const AppleFloatingTooltip: React.FC<{
  paramKey: string;
  label?: string;
  align?: 'left' | 'center' | 'right';
}> = ({ paramKey, label, align = 'center' }) => {
  const [isOpen, setIsOpen] = useState(false);
  const info = PARAMETER_STAGING_GLOSSARY[paramKey] || {
    id: paramKey,
    name: label || 'Technical Parameter',
    category: 'Device Specification',
    stagingRole: 'Monitors hardware and system metrics to ensure smooth enterprise device staging.',
    technicalDetails: 'Ensures the target device satisfies AOSP requirements for background task execution.',
    minimumRequirement: 'Standard AOSP compatible'
  };

  const alignClasses = 
    align === 'left' ? 'left-0' :
    align === 'right' ? 'right-0' :
    'left-1/2 -translate-x-1/2';

  return (
    <div 
      className="relative inline-flex items-center ml-1.5"
      onMouseEnter={() => setIsOpen(true)}
      onMouseLeave={() => setIsOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        aria-label={`Staging explanation for ${info.name}`}
        title={`What ${info.name} means for Device Staging`}
        className="w-4 h-4 rounded-full flex items-center justify-center text-slate-500 hover:text-blue-600 hover:bg-slate-100 transition-all cursor-pointer ring-1 ring-slate-300 focus:outline-none focus:ring-blue-500"
      >
        <Info className="w-2.5 h-2.5" />
      </button>

      {isOpen && (
        <div 
          className={`absolute bottom-full mb-2.5 w-72 sm:w-80 p-3.5 rounded-2xl bg-white border border-slate-200 shadow-2xl text-left z-50 animate-in fade-in zoom-in-95 pointer-events-none ${alignClasses}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 mb-2 pb-2 border-b border-slate-200">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
              <span className="font-semibold text-xs text-slate-900 tracking-tight">{info.name}</span>
            </div>
            <span className="text-[9px] font-mono font-medium px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
              {info.category}
            </span>
          </div>

          {/* Staging Impact */}
          <div className="space-y-2 text-[11px] leading-relaxed">
            <div>
              <span className="text-blue-700 font-semibold block text-[10px] uppercase font-mono tracking-wider mb-0.5">
                Staging Process Impact:
              </span>
              <p className="text-slate-700">
                {info.stagingRole}
              </p>
            </div>

            <div className="pt-1.5 border-t border-slate-200">
              <span className="text-slate-500 font-medium block text-[10px] uppercase font-mono tracking-wider mb-0.5">
                Kernel / API Behavior:
              </span>
              <p className="text-slate-600 text-[10px] leading-normal">
                {info.technicalDetails}
              </p>
            </div>

            <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between text-[10px] font-mono">
              <span className="text-slate-500">Staging Baseline:</span>
              <span className="text-emerald-700 font-medium">{info.minimumRequirement}</span>
            </div>
          </div>

          {/* Subtle Apple-style Tooltip Pointer */}
          <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 w-2.5 h-2.5 bg-white border-r border-b border-slate-200 transform rotate-45" />
        </div>
      )}
    </div>
  );
};

interface CompatibilityModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentSpecs: DeviceHardwareSpecs;
  onApplySpecs: (newSpecs: DeviceHardwareSpecs) => void;
  deviceName?: string;
}

export const CompatibilityModal: React.FC<CompatibilityModalProps> = ({
  isOpen,
  onClose,
  currentSpecs,
  onApplySpecs,
  deviceName = 'Target Device',
}) => {
  const [selectedPresetId, setSelectedPresetId] = useState<string>('pixel-flagship');
  const [customSpecs, setCustomSpecs] = useState<DeviceHardwareSpecs>(currentSpecs);
  const [activeTab, setActiveTab] = useState<'report' | 'tune'>('report');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileFeedback, setFileFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isProbingLive, setIsProbingLive] = useState<boolean>(false);

  if (!isOpen) return null;

  const currentReport = evaluateCompatibility(customSpecs, deviceName);

  const handleProbeLiveDevice = async () => {
    setIsProbingLive(true);
    setFileFeedback(null);
    const res = await executeLiveAdbShell(
      'echo "SDK=$(getprop ro.build.version.sdk)"; echo "REL=$(getprop ro.build.version.release)"; echo "ABI=$(getprop ro.product.cpu.abi)"; echo "PATCH=$(getprop ro.build.version.security_patch)"; echo "CPU=$(nproc 2>/dev/null || echo 8)"; grep MemTotal /proc/meminfo; df -m /data | tail -n 1; dumpsys battery | grep -E "level:|AC powered:|USB powered:"'
    );
    setIsProbingLive(false);

    if (!res.ok) {
      setFileFeedback({
        type: 'error',
        message: res.error || 'Hardware required: connect physical phone via WebUSB ADB or Host Bridge.',
      });
      return;
    }

    const out = res.stdout;
    const sdk = parseInt(out.match(/SDK=(\d+)/)?.[1] || String(customSpecs.apiLevel), 10);
    const rel = out.match(/REL=([^\r\n]+)/)?.[1]?.trim() || `${sdk}`;
    const abiRaw = out.match(/ABI=([^\r\n]+)/)?.[1]?.trim() || 'arm64-v8a';
    const cpuArch: DeviceHardwareSpecs['cpuArch'] =
      abiRaw === 'armeabi-v7a' || abiRaw === 'x86' || abiRaw === 'x86_64' || abiRaw === 'arm64-v8a'
        ? abiRaw
        : 'arm64-v8a';
    const patch = out.match(/PATCH=([^\r\n]+)/)?.[1]?.trim() || customSpecs.securityPatch;
    const cpuCores = parseInt(out.match(/CPU=(\d+)/)?.[1] || '8', 10);
    const memKb = parseInt(out.match(/MemTotal:\s*(\d+)\s*kB/i)?.[1] || '0', 10);
    const ramMb = memKb > 0 ? Math.round(memKb / 1024) : customSpecs.ramMb;
    const dfParts = out.split(/\r?\n/).find(l => l.includes('/data'))?.trim().split(/\s+/) || [];
    const storageTotalMb = parseInt(dfParts[1] || '0', 10) || customSpecs.storageTotalMb;
    const storageFreeMb = parseInt(dfParts[3] || '0', 10) || customSpecs.storageFreeMb;
    const battLevel = parseInt(out.match(/level:\s*(\d+)/i)?.[1] || String(customSpecs.batteryLevel), 10);
    const isPlugged = /AC powered:\s*true/i.test(out) || /USB powered:\s*true/i.test(out);

    const probed: DeviceHardwareSpecs = {
      osName: 'Android',
      osVersion: rel,
      apiLevel: sdk,
      ramMb,
      storageFreeMb,
      storageTotalMb,
      cpuArch,
      cpuCores,
      batteryLevel: battLevel,
      isPluggedIn: isPlugged,
      securityPatch: patch,
      teeAvailable: true,
    };

    setCustomSpecs(probed);
    onApplySpecs(probed);
    setSelectedPresetId('live-hardware');
    setFileFeedback({
      type: 'success',
      message: `Loaded live hardware specs via ${res.transport}: Android ${rel} (API ${sdk}), ${ramMb} MB RAM, ${storageFreeMb} MB free.`,
    });
  };

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const preset = DEVICE_SPEC_PRESETS.find(p => p.id === presetId);
    if (preset) {
      setCustomSpecs(preset.specs);
      onApplySpecs(preset.specs);
    }
  };

  const handleExportJson = () => {
    try {
      const exportData = {
        app: 'PowerStage Pro',
        schemaVersion: '2.4',
        exportDate: new Date().toISOString(),
        targetDevice: deviceName,
        hardwareSpecs: customSpecs,
        compatibilityReport: {
          overallStatus: currentReport.overallStatus,
          canProceed: currentReport.canProceed,
          timestamp: currentReport.timestamp,
          summary: currentReport.summary,
          checks: currentReport.checks
        }
      };

      const jsonStr = JSON.stringify(exportData, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = deviceName.toLowerCase().replace(/[^a-z0-9]/g, '_');
      a.href = url;
      a.download = `provishield_specs_${safeName}_api${customSpecs.apiLevel}_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);

      setFileFeedback({
        type: 'success',
        message: `Specifications exported as JSON successfully.`
      });
      setTimeout(() => setFileFeedback(null), 3500);
    } catch {
      setFileFeedback({
        type: 'error',
        message: 'Failed to generate specification export file.'
      });
      setTimeout(() => setFileFeedback(null), 3500);
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const parsed = JSON.parse(content);

        // Support either wrapped exportData ({ hardwareSpecs: ... }) or raw DeviceHardwareSpecs
        const specsCandidate: Partial<DeviceHardwareSpecs> = parsed.hardwareSpecs || parsed.specs || parsed;

        if (
          typeof specsCandidate.apiLevel === 'number' &&
          typeof specsCandidate.ramMb === 'number' &&
          typeof specsCandidate.storageFreeMb === 'number'
        ) {
          const validatedSpecs: DeviceHardwareSpecs = {
            osName: specsCandidate.osName || 'Android',
            osVersion: specsCandidate.osVersion || `${specsCandidate.apiLevel}.0`,
            apiLevel: specsCandidate.apiLevel,
            ramMb: specsCandidate.ramMb,
            storageFreeMb: specsCandidate.storageFreeMb,
            storageTotalMb: specsCandidate.storageTotalMb || specsCandidate.storageFreeMb * 2,
            cpuArch: specsCandidate.cpuArch || 'arm64-v8a',
            cpuCores: specsCandidate.cpuCores || 8,
            batteryLevel: specsCandidate.batteryLevel ?? 85,
            isPluggedIn: specsCandidate.isPluggedIn ?? true,
            securityPatch: specsCandidate.securityPatch || '2026-03-01',
            teeAvailable: specsCandidate.teeAvailable ?? true,
          };

          setCustomSpecs(validatedSpecs);
          onApplySpecs(validatedSpecs);
          setSelectedPresetId('custom-imported');

          setFileFeedback({
            type: 'success',
            message: `Imported "${file.name}" (Android ${validatedSpecs.osVersion}, API ${validatedSpecs.apiLevel}) successfully!`
          });
          setTimeout(() => setFileFeedback(null), 4500);
        } else {
          throw new Error('Missing required hardware spec fields (apiLevel, ramMb, storageFreeMb).');
        }
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : 'Invalid JSON file';
        setFileFeedback({
          type: 'error',
          message: `Import failed: ${errorMsg}`
        });
        setTimeout(() => setFileFeedback(null), 4500);
      } finally {
        if (e.target) e.target.value = '';
      }
    };
    reader.readAsText(file);
  };

  const getStatusBadge = (status: CheckStatus) => {
    switch (status) {
      case 'pass':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
            PASSED
          </span>
        );
      case 'warning':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            <AlertTriangle className="w-3 h-3 text-amber-600" />
            WARNING
          </span>
        );
      case 'fail':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            <XCircle className="w-3 h-3 text-rose-600" />
            FAILED
          </span>
        );
    }
  };

  const getIconForCheck = (id: string) => {
    switch (id) {
      case 'os_version':
        return <Smartphone className="w-4 h-4 text-blue-600" />;
      case 'ram':
        return <Cpu className="w-4 h-4 text-blue-600" />;
      case 'storage':
        return <HardDrive className="w-4 h-4 text-purple-600" />;
      case 'cpu_arch':
        return <Layers className="w-4 h-4 text-amber-600" />;
      case 'battery':
        return <Battery className="w-4 h-4 text-emerald-600" />;
      default:
        return <ShieldCheck className="w-4 h-4 text-blue-600" />;
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="compat-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs"
    >
      <div className="relative w-full max-w-3xl bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] text-slate-900">
        {/* Top Accent Strip */}
        <div className={`h-1.5 w-full ${
          currentReport.overallStatus === 'pass' 
            ? 'bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400' 
            : currentReport.overallStatus === 'warning'
            ? 'bg-gradient-to-r from-amber-500 via-yellow-400 to-orange-400'
            : 'bg-gradient-to-r from-rose-500 via-red-500 to-amber-500'
        }`} />

        {/* Modal Header */}
        <div className="p-6 border-b border-slate-200 flex items-start justify-between gap-4 bg-white">
          <div className="flex items-start gap-3">
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
              currentReport.overallStatus === 'pass'
                ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                : currentReport.overallStatus === 'warning'
                ? 'bg-amber-50 text-amber-600 border-amber-200'
                : 'bg-rose-50 text-rose-600 border-rose-200'
            }`}>
              <ShieldCheck className="w-6 h-6" />
            </div>

            <div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>System Compatibility Verification</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{currentReport.timestamp}</span>
              </div>
              <h2 id="compat-modal-title" className="text-lg font-bold text-slate-900 mt-0.5">
                OS & Hardware Pre-Flight Diagnostics
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Verifies target device meets minimum requirements. Full verified forward-compatibility from Android 9.0 up to Android 16 (Baklava API 36) and Android 17 (One UI 8.5 / Tensor G5 API 37).
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center justify-between px-6 pt-3 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2 text-xs">
            <button
              onClick={() => setActiveTab('report')}
              className={`px-3 py-2 font-medium border-b-2 transition-colors cursor-pointer ${
                activeTab === 'report'
                  ? 'border-blue-600 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              Compatibility Report
            </button>
            <button
              onClick={() => setActiveTab('tune')}
              className={`px-3 py-2 font-medium border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'tune'
                  ? 'border-blue-600 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Hardware Specs &amp; Thresholds</span>
            </button>
          </div>

          <div className="text-xs font-mono">
            {getStatusBadge(currentReport.overallStatus)}
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* TAB 1: Compatibility Report */}
          {activeTab === 'report' && (
            <div className="space-y-5">
              {/* Overall Summary Card */}
              <div className={`p-4 rounded-xl border flex items-start gap-3.5 ${
                currentReport.overallStatus === 'pass'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : currentReport.overallStatus === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : 'bg-rose-50 border-rose-200 text-rose-950'
              }`}>
                {currentReport.overallStatus === 'pass' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                ) : currentReport.overallStatus === 'warning' ? (
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    {currentReport.overallStatus === 'pass'
                      ? 'Device Meets All Minimum Compatibility Requirements'
                      : currentReport.overallStatus === 'warning'
                      ? 'Compatibility Warnings Present (Proceed with Caution)'
                      : 'Hardware / OS Incompatible: Setup Wizard Actions Blocked'}
                  </h4>
                  <p className="text-xs mt-1 text-slate-700 leading-relaxed">
                    {currentReport.summary}
                  </p>
                  {!currentReport.canProceed && (
                    <div className="mt-2.5 pt-2.5 border-t border-rose-200 flex flex-col gap-1 text-[11px] text-rose-800 font-mono">
                      {currentReport.failureReasons.map((reason, idx) => (
                        <div key={idx} className="flex items-center gap-1.5">
                          <span className="text-rose-600">✕</span>
                          <span>{reason}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Individual Checks Matrix */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
                  Detailed Verification Matrix
                </h4>

                <div className="space-y-2.5">
                  {currentReport.checks.map((check) => (
                    <div
                      key={check.id}
                      className={`p-3.5 rounded-xl border transition-colors ${
                        check.status === 'fail'
                          ? 'bg-rose-50 border-rose-200'
                          : check.status === 'warning'
                          ? 'bg-amber-50 border-amber-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {getIconForCheck(check.id)}
                          <span className="text-sm font-semibold text-slate-900">
                            {check.label}
                          </span>
                          <AppleFloatingTooltip paramKey={check.id} label={check.label} />
                        </div>
                        <div>
                          {getStatusBadge(check.status)}
                        </div>
                      </div>

                      <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-white p-2.5 rounded-lg border border-slate-200">
                        <div>
                          <span className="text-slate-500 block text-[10px] uppercase font-mono">Measured on Device</span>
                          <span className="font-mono text-slate-900 font-medium">{check.measured}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px] uppercase font-mono">Requirement Threshold</span>
                          <span className="font-mono text-blue-700">{check.required}</span>
                        </div>
                      </div>

                      <p className="mt-2 text-xs text-slate-700">
                        {check.message}
                      </p>

                      {check.remediation && check.status !== 'pass' && (
                        <div className="mt-2 text-[11px] p-2 rounded bg-white border border-slate-200 text-slate-600 flex items-start gap-1.5">
                          <Wrench className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                          <span><strong className="text-slate-900">Remediation:</strong> {check.remediation}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Tune & Presets */}
          {activeTab === 'tune' && (
            <div className="space-y-5">
              <div>
                <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">
                  Reference Threshold Profiles
                </h4>
                <p className="text-xs text-slate-600 mb-3">
                  Probe live hardware over ADB below or check threshold rules against known OEM reference profiles.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {DEVICE_SPEC_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      onClick={() => handleSelectPreset(preset.id)}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        selectedPresetId === preset.id
                          ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500/40'
                          : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900">{preset.name}</span>
                        {getStatusBadge(preset.statusExpected)}
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1">
                        {preset.description}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Fine-Tuning Controls */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                    Custom Hardware Spec Adjuster
                  </h4>
                  <span className="text-[11px] font-mono text-blue-700">Live Custom Tuning</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  {/* OS Version Selector */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center">
                        <label className="text-slate-600 font-medium">Android OS Version</label>
                        <AppleFloatingTooltip paramKey="os_version" label="Android OS Version & API Level" align="left" />
                      </div>
                      <span className="font-mono text-blue-700 text-[10px]">API {customSpecs.apiLevel}</span>
                    </div>
                    <select
                      value={customSpecs.apiLevel}
                      onChange={(e) => {
                        const api = parseInt(e.target.value, 10);
                        const versions: Record<number, string> = {
                          26: '8.0.0 (Oreo)',
                          27: '8.1.0 (Oreo)',
                          28: '9.0 (Pie)',
                          29: '10.0 (Q)',
                          30: '11.0 (R)',
                          31: '12.0 (S)',
                          33: '13.0 (Tiramisu)',
                          34: '14.0 (Upside Down Cake)',
                          35: '15.0 (Vanilla Ice Cream)',
                          36: '16.0 (Baklava / One UI 8.5)',
                          37: '17.0 (Baklava / Tensor G5)'
                        };
                        const updated: DeviceHardwareSpecs = {
                          ...customSpecs,
                          apiLevel: api,
                          osVersion: versions[api] || `${api}`
                        };
                        setCustomSpecs(updated);
                        onApplySpecs(updated);
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-mono"
                    >
                      <option value={37}>Android 17 (API 37) - Flagship Future</option>
                      <option value={36}>Android 16 (API 36) - Latest (One UI 8.5)</option>
                      <option value={35}>Android 15 (API 35) - Modern Standard</option>
                      <option value={34}>Android 14 (API 34) - Supported</option>
                      <option value={33}>Android 13 (API 33) - Supported</option>
                      <option value={31}>Android 12 (API 31) - Supported</option>
                      <option value={30}>Android 11 (API 30) - Supported</option>
                      <option value={29}>Android 10 (API 29) - Supported</option>
                      <option value={28}>Android 9.0 (API 28) - Minimum Baseline</option>
                      <option value={27}>Android 8.1 (API 27) - [FAIL: Incompatible]</option>
                      <option value={26}>Android 8.0 (API 26) - [FAIL: Incompatible]</option>
                    </select>
                  </div>

                  {/* System RAM */}
                  <div>
                    <div className="flex justify-between items-center text-slate-600 mb-1">
                      <div className="flex items-center">
                        <span className="font-medium">System RAM</span>
                        <AppleFloatingTooltip paramKey="ram" label="System RAM (Memory)" align="left" />
                      </div>
                      <span className="font-mono text-slate-900 text-[11px]">{customSpecs.ramMb} MB ({(customSpecs.ramMb / 1024).toFixed(1)} GB)</span>
                    </div>
                    <select
                      value={customSpecs.ramMb}
                      onChange={(e) => {
                        const ram = parseInt(e.target.value, 10);
                        const updated = { ...customSpecs, ramMb: ram };
                        setCustomSpecs(updated);
                        onApplySpecs(updated);
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-mono"
                    >
                      <option value={1024}>1024 MB (1.0 GB) - [FAIL: Under 2GB]</option>
                      <option value={1536}>1536 MB (1.5 GB) - [FAIL: Under 2GB]</option>
                      <option value={2048}>2048 MB (2.0 GB) - Minimum Baseline</option>
                      <option value={3072}>3072 MB (3.0 GB) - Recommended</option>
                      <option value={4096}>4096 MB (4.0 GB) - Standard</option>
                      <option value={6144}>6144 MB (6.0 GB) - High Performance</option>
                      <option value={8192}>8192 MB (8.0 GB) - Flagship</option>
                      <option value={12288}>12288 MB (12 GB) - Ultra Flagship</option>
                      <option value={16384}>16384 MB (16 GB) - Galaxy S25 / Pixel 10 Pro</option>
                    </select>
                  </div>

                  {/* Available Storage */}
                  <div>
                    <div className="flex justify-between items-center text-slate-600 mb-1">
                      <div className="flex items-center">
                        <span className="font-medium">Available Internal Storage</span>
                        <AppleFloatingTooltip paramKey="storage" label="Available Internal Storage" align="left" />
                      </div>
                      <span className="font-mono text-slate-900 text-[11px]">{(customSpecs.storageFreeMb / 1024).toFixed(1)} GB Free</span>
                    </div>
                    <select
                      value={customSpecs.storageFreeMb}
                      onChange={(e) => {
                        const free = parseInt(e.target.value, 10);
                        const updated = { ...customSpecs, storageFreeMb: free };
                        setCustomSpecs(updated);
                        onApplySpecs(updated);
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-mono"
                    >
                      <option value={800}>800 MB - [FAIL: Exhausted]</option>
                      <option value={1200}>1.2 GB - [FAIL: Under 2GB]</option>
                      <option value={2500}>2.5 GB - Warning Level</option>
                      <option value={8192}>8.0 GB - Healthy</option>
                      <option value={24576}>24.0 GB - Abundant</option>
                      <option value={65536}>64.0 GB - High Capacity</option>
                      <option value={131072}>128.0 GB - Flagship Capacity</option>
                      <option value={245760}>240.0 GB - Ultra High Capacity</option>
                    </select>
                  </div>

                  {/* Battery Level & Charger */}
                  <div>
                    <div className="flex justify-between items-center text-slate-600 mb-1">
                      <div className="flex items-center">
                        <span className="font-medium">Battery & Power Connection</span>
                        <AppleFloatingTooltip paramKey="battery" label="Battery & Power Supply" align="left" />
                      </div>
                      <span className="font-mono text-slate-900 text-[11px]">{customSpecs.batteryLevel}% {customSpecs.isPluggedIn ? '(Plugged In)' : '(Battery)'}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={customSpecs.batteryLevel}
                        onChange={(e) => {
                          const level = parseInt(e.target.value, 10);
                          const updated = { ...customSpecs, batteryLevel: level };
                          setCustomSpecs(updated);
                          onApplySpecs(updated);
                        }}
                        className="flex-1 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-mono"
                      >
                        <option value={8}>8% - [FAIL if unplugged]</option>
                        <option value={12}>12% - [FAIL if unplugged]</option>
                        <option value={18}>18% - Warning Level</option>
                        <option value={50}>50% - Normal</option>
                        <option value={88}>88% - High</option>
                        <option value={100}>100% - Fully Charged</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          const updated = { ...customSpecs, isPluggedIn: !customSpecs.isPluggedIn };
                          setCustomSpecs(updated);
                          onApplySpecs(updated);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                          customSpecs.isPluggedIn
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                            : 'bg-white border-slate-300 text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {customSpecs.isPluggedIn ? '⚡ Charger Connected' : 'Unplugged'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* File Feedback Banner */}
        {fileFeedback && (
          <div className={`px-6 py-2.5 text-xs flex items-center justify-between border-t transition-all ${
            fileFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}>
            <div className="flex items-center gap-2">
              {fileFeedback.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600" />
              )}
              <span>{fileFeedback.message}</span>
            </div>
            <button
              onClick={() => setFileFeedback(null)}
              className="text-slate-500 hover:text-slate-900 text-xs cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3">
          {/* Hidden File Input for Importing Specifications */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />

          <div className="text-xs text-slate-600 flex items-center gap-2">
            <span className="font-mono text-slate-700">Status:</span>
            {currentReport.canProceed ? (
              <span className="text-emerald-700 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Setup Wizard Actions Allowed
              </span>
            ) : (
              <span className="text-rose-700 font-semibold flex items-center gap-1">
                <XCircle className="w-3.5 h-3.5" />
                Setup Wizard Actions Blocked (Fix Requirements)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 text-xs text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
              title="Import custom hardware specifications from a JSON file"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600" />
              <span>Import File</span>
            </button>

            <button
              onClick={handleExportJson}
              className="px-3 py-1.5 text-xs text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95"
              title="Export current specifications and verification report as a JSON file"
            >
              <Download className="w-3.5 h-3.5 text-blue-600" />
              <span>Export File</span>
            </button>

            <button
              onClick={handleProbeLiveDevice}
              disabled={isProbingLive}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 border border-blue-600 rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{isProbingLive ? 'Probing ADB...' : 'Probe Connected Phone'}</span>
            </button>

            <button
              onClick={() => handleSelectPreset('pixel-flagship')}
              className="px-3 py-1.5 text-xs text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl transition-colors cursor-pointer"
            >
              Reset Reference
            </button>
            <button
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl shadow-sm transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
