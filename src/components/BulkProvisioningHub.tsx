import React, { useState, useRef } from 'react';
import {
  BulkDeviceSlot,
  BulkHubCapacity,
  BulkExecutionMode
} from '../types/bulk';
import { generateAuditReportCsv } from '../data/bulkFleetPresets';
import { OEMProfile } from '../types';
import { IapUserState } from '../types/iap';
import { WebUsbAdbTransport } from '../utils/webUsbAdbTransport';
import { ANDROID_VENDOR_IDS } from '../utils/webAdbProtocol';
import {
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
} from '../utils/dualPlaneCommandBus';
import {
  formatHardwarePolicyError,
  requestUsbDeviceSafe,
} from '../utils/hardwarePolicyGuard';
import {
  Layers,
  Zap,
  RotateCcw,
  CheckCircle2,
  Usb,
  Trash2,
  X,
  Terminal,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet
} from 'lucide-react';

interface BulkProvisioningHubProps {
  onLogTelemetry: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
  userIapState: IapUserState;
  onUpdateIapState: (newState: IapUserState) => void;
  onOpenIapModal: () => void;
  selectedProfile: OEMProfile;
}

function createEmptySlot(portNumber: number): BulkDeviceSlot {
  return {
    portNumber,
    id: `port-${portNumber}-empty`,
    serialNumber: '',
    modelName: 'Empty Port',
    manufacturer: 'None',
    oemProfileId: 'generic_aosp',
    setupPackage: '',
    osVersion: '',
    apiLevel: 0,
    batteryLevel: 0,
    vbusVoltage: 5.0,
    vbusAmperage: 0,
    status: 'empty',
    progressPercent: 0,
    currentStepMessage: 'No USB connection detected.',
    selectedForBatch: false,
  };
}

function createEmptySlots(capacity: BulkHubCapacity): BulkDeviceSlot[] {
  return Array.from({ length: capacity }, (_, i) => createEmptySlot(i + 1));
}

export const BulkProvisioningHub: React.FC<BulkProvisioningHubProps> = ({
  onLogTelemetry,
  userIapState,
  onUpdateIapState,
  onOpenIapModal,
  selectedProfile,
}) => {
  const [hubCapacity, setHubCapacity] = useState<BulkHubCapacity>(8);
  const [slots, setSlots] = useState<BulkDeviceSlot[]>(() => createEmptySlots(8));
  const [executionMode, setExecutionMode] = useState<BulkExecutionMode>('parallel');
  const [autoStageOnConnect, setAutoStageOnConnect] = useState<boolean>(false);
  const [isBatchRunning, setIsBatchRunning] = useState<boolean>(false);
  const [batchProgress, setBatchProgress] = useState<{ total: number; completed: number }>({ total: 0, completed: 0 });
  const [batchTerminalLogs, setBatchTerminalLogs] = useState<string[]>([]);
  const [isTerminalExpanded, setIsTerminalExpanded] = useState<boolean>(false);
  const [batchNotice, setBatchNotice] = useState<{ type: 'info' | 'warn' | 'success'; text: string } | null>(null);
  const portTransportsRef = useRef<
    Map<number, { kind: 'webusb'; transport: WebUsbAdbTransport; rawDevice: any } | { kind: 'host_adb'; serial: string }>
  >(new Map());

  const connectedSlots = slots.filter(s => s.status !== 'empty');
  const pendingStageSlots = slots.filter(s => s.status === 'wizard_detected');
  const unlockedSlots = slots.filter(s => s.status === 'unlocked');
  const selectedSlots = slots.filter(s => s.selectedForBatch && s.status === 'wizard_detected');

  const appendBatchLog = (msg: string) => {
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setBatchTerminalLogs(prev => [`[${timestamp}] ${msg}`, ...prev.slice(0, 99)]);
  };

  const handleCapacityChange = (newCapacity: BulkHubCapacity) => {
    setHubCapacity(newCapacity);
    setSlots(prev => {
      if (newCapacity > prev.length) {
        const addition: BulkDeviceSlot[] = [];
        for (let p = prev.length + 1; p <= newCapacity; p++) {
          addition.push(createEmptySlot(p));
        }
        return [...prev, ...addition];
      }
      return prev.slice(0, newCapacity);
    });
    appendBatchLog(`USB Hub rack capacity set to ${newCapacity} physical ports.`);
  };

  const toggleSlotSelection = (portNumber: number) => {
    setSlots(prev => prev.map(slot => (
      slot.portNumber === portNumber
        ? { ...slot, selectedForBatch: !slot.selectedForBatch }
        : slot
    )));
  };

  const handleSelectAll = (select: boolean) => {
    setSlots(prev => prev.map(slot => ({
      ...slot,
      selectedForBatch: select && slot.status === 'wizard_detected',
    })));
  };

  const handleUnplugDevice = (portNumber: number) => {
    const slot = slots.find(s => s.portNumber === portNumber);
    if (!slot || slot.status === 'empty') return;
    portTransportsRef.current.delete(portNumber);
    appendBatchLog(`[PORT ${portNumber.toString().padStart(2, '0')}] Unbound hardware slot: ${slot.modelName} (${slot.serialNumber})`);
    setSlots(prev => prev.map(s => s.portNumber === portNumber ? createEmptySlot(portNumber) : s));
  };

  const handleResetFleetToSetupWizard = () => {
    setSlots(prev => prev.map(s => {
      if (s.status !== 'empty') {
        return {
          ...s,
          status: 'wizard_detected',
          progressPercent: 0,
          currentStepMessage: `${s.setupPackage || selectedProfile.setupPackage} staged. Ready for live ADB exit.`,
          selectedForBatch: true,
          latencyMs: undefined,
          provisionedAt: undefined,
        };
      }
      return s;
    }));
    appendBatchLog('Reset all bound physical device slots back to pending status.');
  };

  // Discover live WebUSB devices and/or Host Companion `adb devices -l` endpoints
  const handleScanOrPairLiveUsb = async (requestNew: boolean) => {
    setBatchNotice(null);
    const updatedSlots = createEmptySlots(hubCapacity);
    portTransportsRef.current.clear();
    let boundCount = 0;

    // 1. Check WebUSB
    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
    } catch {
      usb = null;
    }
    if (usb) {
      try {
        let devices: any[] = await usb.getDevices();
        if (requestNew) {
          const vendorFilters = ANDROID_VENDOR_IDS.map((v) => ({ vendorId: v.vendorId }));
          const picked = await requestUsbDeviceSafe(usb, {
            filters: [
              { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 },
              ...vendorFilters,
            ],
          });
          if (picked && !devices.some((d) => d === picked)) {
            devices = [picked, ...devices];
          }
        }

        for (let i = 0; i < Math.min(devices.length, updatedSlots.length); i++) {
          const rawDev = devices[i];
          const portNum = updatedSlots[i].portNumber;
          const transport = new WebUsbAdbTransport();
          portTransportsRef.current.set(portNum, { kind: 'webusb', transport, rawDevice: rawDev });

          const vidHex = typeof rawDev?.vendorId === 'number' ? rawDev.vendorId.toString(16) : '0000';
          const sn = rawDev?.serialNumber || `USB-${vidHex}`;
          updatedSlots[i] = {
            ...updatedSlots[i],
            id: `live-usb-${portNum}-${sn}`,
            serialNumber: sn,
            modelName: rawDev?.productName || 'Live USB Android Handset',
            manufacturer: rawDev?.manufacturerName || `VID 0x${vidHex}`,
            oemProfileId: selectedProfile.id,
            setupPackage: selectedProfile.setupPackage,
            osVersion: 'Live WebUSB',
            apiLevel: 34,
            batteryLevel: 100,
            vbusVoltage: 5.0,
            vbusAmperage: 0,
            status: 'wizard_detected',
            progressPercent: 0,
            currentStepMessage: 'Physical USB paired — ready for live ADB handshake & OOBE execution.',
            selectedForBatch: true,
          };
          boundCount++;
        }
      } catch (err: any) {
        if (requestNew) {
          appendBatchLog(`[USB HUB] ${formatHardwarePolicyError(err, 'WebUSB')}`);
        }
      }
    }

    // 2. Also query Host Companion `adb devices -l` for physical devices claimed by host ADB
    const cfg = loadHostBridgeConfig();
    const health = await pingHostBridge(cfg);
    if (health.online && boundCount < updatedSlots.length) {
      const devRes = await executeHostBridgeCommand(cfg, 'adb devices -l');
      if (devRes.ok) {
        const lines = devRes.stdout
          .split(/\r?\n/)
          .map(l => l.trim())
          .filter(l => l && !l.startsWith('List of devices') && /\sdevice(\s|$)/.test(l));

        for (const line of lines) {
          if (boundCount >= updatedSlots.length) break;
          const parts = line.split(/\s+/);
          const serial = parts[0];
          const modelMatch = line.match(/model:([^\s]+)/);
          const modelName = modelMatch ? modelMatch[1].replace(/_/g, ' ') : `Host ADB (${serial})`;
          // Skip if already bound with same serial
          if (updatedSlots.some(s => s.serialNumber === serial)) continue;

          const portNum = updatedSlots[boundCount].portNumber;
          portTransportsRef.current.set(portNum, { kind: 'host_adb', serial });
          updatedSlots[boundCount] = {
            ...updatedSlots[boundCount],
            id: `host-adb-${portNum}-${serial}`,
            serialNumber: serial,
            modelName,
            manufacturer: 'Host ADB',
            oemProfileId: selectedProfile.id,
            setupPackage: selectedProfile.setupPackage,
            osVersion: 'Live Host ADB',
            apiLevel: 34,
            batteryLevel: 100,
            vbusVoltage: 5.0,
            vbusAmperage: 0,
            status: 'wizard_detected',
            progressPercent: 0,
            currentStepMessage: `Bound via Host ADB (-s ${serial}). Ready to execute.`,
            selectedForBatch: true,
          };
          boundCount++;
        }
      }
    }

    if (boundCount === 0) {
      setBatchNotice({
        type: 'warn',
        text: usb
          ? 'No physical Android handsets detected via WebUSB or Host Companion ADB (127.0.0.1:8765).'
          : 'WebUSB is unavailable in this browser and Host Companion ADB (127.0.0.1:8765) is offline.',
      });
      return;
    }

    setSlots(updatedSlots);
    setBatchNotice({
      type: 'success',
      text: `Bound ${boundCount} live physical handset(s) across ports 01–${String(boundCount).padStart(2, '0')}.`,
    });
    appendBatchLog(`[USB HUB] Bound ${boundCount} physical hardware endpoint(s).`);

    if (autoStageOnConnect) {
      for (let i = 0; i < boundCount; i++) {
        void executeStageOnDevice(updatedSlots[i].portNumber);
      }
    }
  };

  // Single device stage execution — strictly requires bound physical hardware
  const executeStageOnDevice = async (portNumber: number): Promise<boolean> => {
    const slot = slots.find(s => s.portNumber === portNumber);
    if (!slot || slot.status === 'empty' || slot.status === 'unlocked') return false;

    const bound = portTransportsRef.current.get(portNumber);
    if (!bound) {
      setBatchNotice({
        type: 'warn',
        text: `Port ${portNumber} has no bound physical hardware transport. Click "Bind Live USB Phone(s)" first.`,
      });
      appendBatchLog(`[PORT ${portNumber.toString().padStart(2, '0')}] HARDWARE REQUIRED: No physical USB/Host transport bound.`);
      return false;
    }

    if (!userIapState.isUnlimited && userIapState.availablePhoneCredits < 1) {
      appendBatchLog(`[PORT ${portNumber.toString().padStart(2, '0')}] INSUFFICIENT PASSES: 1 pass required.`);
      onOpenIapModal();
      return false;
    }

    setSlots(prev => prev.map(s => s.portNumber === portNumber ? {
      ...s,
      status: 'provisioning',
      progressPercent: 25,
      currentStepMessage:
        bound.kind === 'webusb'
          ? 'Authenticating live RSA-2048 ADB session over WebUSB...'
          : `Executing live Host ADB provisioning on ${bound.serial}...`,
    } : s));

    try {
      const t0 = performance.now();
      let durationMs = 0;
      let detailOut = '';

      if (bound.kind === 'webusb') {
        if (!bound.transport.isConnected()) {
          await bound.transport.connectAndAuthenticate(
            (m) => appendBatchLog(`[PORT ${portNumber.toString().padStart(2, '0')} USB] ${m}`),
            false,
            bound.rawDevice
          );
        }
        setSlots(prev => prev.map(s => s.portNumber === portNumber ? {
          ...s,
          progressPercent: 70,
          currentStepMessage: `Executing OOBE sequence on ${slot.modelName}...`,
        } : s));

        const res = await bound.transport.runProvisioningCompletionSequence([
          slot.setupPackage,
          selectedProfile.setupPackage,
        ]);
        durationMs = res.durationMs;
        detailOut = res.stdout;
      } else {
        const cfg = loadHostBridgeConfig();
        const pkg = slot.setupPackage || selectedProfile.setupPackage;
        const cmd = `adb -s ${bound.serial} shell "settings put global device_provisioned 1 && settings put secure user_setup_complete 1 && pm disable-user --user 0 ${pkg}"`;
        const res = await executeHostBridgeCommand(cfg, cmd);
        if (!res.ok) {
          throw new Error(res.error || res.stderr || `Host ADB failed (${res.exitCode})`);
        }
        durationMs = performance.now() - t0;
        detailOut = res.stdout || 'Provisioned';
      }

      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setSlots(prev => prev.map(s => s.portNumber === portNumber ? {
        ...s,
        status: 'unlocked',
        progressPercent: 100,
        currentStepMessage: `Live hardware provisioned in ${durationMs.toFixed(1)}ms`,
        latencyMs: durationMs,
        provisionedAt: timeStr,
        selectedForBatch: false,
      } : s));
      appendBatchLog(`[PORT ${portNumber.toString().padStart(2, '0')}] LIVE SUCCESS in ${durationMs.toFixed(1)}ms -> ${detailOut}`);
    } catch (err: any) {
      setSlots(prev => prev.map(s => s.portNumber === portNumber ? {
        ...s,
        status: 'wizard_detected',
        progressPercent: 0,
        currentStepMessage: `Hardware Error: ${err?.message || 'Check USB Debugging prompt'}`,
      } : s));
      appendBatchLog(`[PORT ${portNumber.toString().padStart(2, '0')}] HARDWARE ERROR: ${err?.message || 'Execution failed'}`);
      return false;
    }

    if (!userIapState.isUnlimited) {
      const updatedCredits = Math.max(0, userIapState.availablePhoneCredits - 1);
      onUpdateIapState({
        ...userIapState,
        availablePhoneCredits: updatedCredits,
        totalPhonesProvisioned: userIapState.totalPhonesProvisioned + 1,
      });
    }

    return true;
  };

  // Mass Provisioning Batch Execution
  const handleExecuteBatch = async () => {
    const targetSlots = slots.filter(s => s.selectedForBatch && s.status === 'wizard_detected');
    if (targetSlots.length === 0) {
      setBatchNotice({
        type: 'warn',
        text: 'Bind and select at least one physical USB phone slot before launching batch provisioning.',
      });
      return;
    }

    if (!userIapState.isUnlimited && userIapState.availablePhoneCredits < targetSlots.length) {
      const diff = targetSlots.length - userIapState.availablePhoneCredits;
      setBatchNotice({
        type: 'warn',
        text: `Batch requires ${targetSlots.length} passes (${diff} additional needed). Opening pass selector...`,
      });
      onOpenIapModal();
      return;
    }

    setBatchNotice(null);
    setIsBatchRunning(true);
    setBatchProgress({ total: targetSlots.length, completed: 0 });
    appendBatchLog(`[MASS BATCH] Starting live hardware staging for ${targetSlots.length} devices in ${executionMode.toUpperCase()} mode...`);
    onLogTelemetry('action', `[Bulk Hub] Starting live hardware staging of ${targetSlots.length} phones (${executionMode} mode).`);

    const batchStart = performance.now();
    let completedCount = 0;

    if (executionMode === 'parallel') {
      await Promise.all(targetSlots.map(async (slot) => {
        const success = await executeStageOnDevice(slot.portNumber);
        if (success) {
          completedCount++;
          setBatchProgress({ total: targetSlots.length, completed: completedCount });
        }
      }));
    } else {
      for (const slot of targetSlots) {
        const success = await executeStageOnDevice(slot.portNumber);
        if (success) completedCount++;
        setBatchProgress({ total: targetSlots.length, completed: completedCount });
      }
    }

    const totalBatchLatency = performance.now() - batchStart;
    setIsBatchRunning(false);
    appendBatchLog(`[MASS BATCH COMPLETE] Provisioned ${completedCount} physical device(s) in ${(totalBatchLatency / 1000).toFixed(2)}s.`);
    onLogTelemetry('success', `[Bulk Hub] Batch completed: ${completedCount} of ${targetSlots.length} physical devices provisioned in ${(totalBatchLatency / 1000).toFixed(2)}s.`);
  };

  const handleExportCsv = () => {
    const csv = generateAuditReportCsv(slots);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `powerstage_fleet_audit_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    appendBatchLog(`Exported fleet audit report: ${slots.filter(s => s.status !== 'empty').length} device records saved.`);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Top Banner */}
      <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
              <Layers className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                  Bulk Fleet Provisioning Hub
                </h2>
                <span className="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-mono">
                  Hardware-Only Multi-Port
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Bind physical Android devices via WebUSB ADB or Host Companion (`adb devices -l`) to execute parallel setup wizard provisioning.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => handleScanOrPairLiveUsb(true)}
              className="px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>Bind Live USB / Host Phone(s)</span>
            </button>

            <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono">
              <span className="text-slate-500 text-[11px] mr-1.5">Passes:</span>
              <strong className={userIapState.isUnlimited ? 'text-purple-700' : userIapState.availablePhoneCredits > 0 ? 'text-emerald-700' : 'text-amber-700'}>
                {userIapState.isUnlimited ? 'Unlimited' : `${userIapState.availablePhoneCredits} Available`}
              </strong>
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>Export CSV Audit</span>
            </button>

            <button
              type="button"
              disabled={isBatchRunning || selectedSlots.length === 0}
              onClick={handleExecuteBatch}
              className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all flex items-center gap-2 cursor-pointer shadow-sm"
            >
              {isBatchRunning ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Processing Batch ({batchProgress.completed}/{batchProgress.total})...</span>
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4 fill-current" />
                  <span>Provision Selected ({selectedSlots.length})</span>
                </>
              )}
            </button>
          </div>
        </div>

        {batchNotice && (
          <div
            className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
              batchNotice.type === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : batchNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-blue-50 border-blue-200 text-blue-800'
            }`}
          >
            <span>{batchNotice.text}</span>
            <button
              type="button"
              onClick={() => setBatchNotice(null)}
              className="text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Fleet KPI Metric Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 pt-1 text-xs">
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Hub Capacity</span>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-xl font-bold font-mono text-slate-900">{hubCapacity}</span>
              <span className="text-slate-500">Ports</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Bound Hardware</span>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-xl font-bold font-mono text-blue-600">{connectedSlots.length}</span>
              <span className="text-slate-500">Devices</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Pending</span>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-xl font-bold font-mono text-amber-600">{pendingStageSlots.length}</span>
              <span className="text-slate-500">Ready</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Provisioned</span>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-xl font-bold font-mono text-emerald-600">{unlockedSlots.length}</span>
              <span className="text-slate-500">Complete</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Mode</span>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-sm font-bold font-mono text-blue-700 uppercase">{executionMode}</span>
            </div>
          </div>

          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-[11px] text-slate-500 block">Auto-Stage</span>
            <div className="mt-1 flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${autoStageOnConnect ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
              <span className={`font-mono font-bold ${autoStageOnConnect ? 'text-emerald-700' : 'text-slate-500'}`}>
                {autoStageOnConnect ? 'ACTIVE' : 'OFF'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Control Panel */}
      <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-slate-600 font-medium">Rack Size:</span>
            <div className="flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 font-mono">
              {[4, 8, 16, 24].map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => handleCapacityChange(size as BulkHubCapacity)}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                    hubCapacity === size
                      ? 'bg-blue-600 text-white font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {size}P
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-slate-600 font-medium">Execution:</span>
            <div className="flex p-0.5 bg-slate-100 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setExecutionMode('parallel')}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer font-medium ${
                  executionMode === 'parallel'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Parallel
              </button>
              <button
                type="button"
                onClick={() => setExecutionMode('staggered')}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer font-medium ${
                  executionMode === 'staggered'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Staggered
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2 cursor-pointer text-slate-700 select-none">
            <input
              type="checkbox"
              checked={autoStageOnConnect}
              onChange={(e) => setAutoStageOnConnect(e.target.checked)}
              className="w-4 h-4 rounded bg-white border-slate-300 text-emerald-600 focus:ring-0 cursor-pointer"
            />
            <span>Auto-Stage on Bind</span>
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleSelectAll(true)}
            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 rounded-lg border border-slate-200 transition-colors cursor-pointer"
          >
            Select Pending ({pendingStageSlots.length})
          </button>
          <button
            type="button"
            onClick={() => handleSelectAll(false)}
            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 transition-colors cursor-pointer"
          >
            Deselect All
          </button>
          <button
            type="button"
            onClick={handleResetFleetToSetupWizard}
            className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded-lg transition-colors cursor-pointer flex items-center gap-1 font-medium"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Slots</span>
          </button>
        </div>
      </div>

      {/* Rack Slots Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {slots.map((slot) => {
          const isSlotActive = slot.status !== 'empty';
          const isProvisioned = slot.status === 'unlocked';
          const isPending = slot.status === 'wizard_detected';
          const isRunning = slot.status === 'provisioning';

          return (
            <div
              key={slot.id}
              className={`relative rounded-xl border p-4 transition-all flex flex-col justify-between ${
                slot.status === 'empty'
                  ? 'bg-slate-50 border-dashed border-slate-300 text-slate-500 hover:border-slate-400'
                  : isProvisioned
                  ? 'bg-emerald-50/40 border-emerald-300 shadow-xs'
                  : isRunning
                  ? 'bg-blue-50/40 border-blue-400 ring-1 ring-blue-300'
                  : slot.selectedForBatch
                  ? 'bg-white border-amber-400 ring-1 ring-amber-200 shadow-xs'
                  : 'bg-white border-slate-200 hover:border-slate-300 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                    PORT {slot.portNumber.toString().padStart(2, '0')}
                  </span>

                  <div className="flex items-center gap-1.5 text-[11px] font-mono">
                    <span className={`w-2.5 h-2.5 rounded-full ${
                      slot.status === 'empty'
                        ? 'bg-slate-300'
                        : isProvisioned
                        ? 'bg-emerald-500'
                        : isRunning
                        ? 'bg-blue-500 animate-ping'
                        : 'bg-amber-500 animate-pulse'
                    }`} />
                    <span className={
                      slot.status === 'empty'
                        ? 'text-slate-400'
                        : isProvisioned
                        ? 'text-emerald-700 font-semibold'
                        : isRunning
                        ? 'text-blue-700 font-semibold'
                        : 'text-amber-700 font-semibold'
                    }>
                      {slot.status === 'empty' && 'EMPTY'}
                      {slot.status === 'wizard_detected' && 'BOUND'}
                      {slot.status === 'provisioning' && 'EXECUTING...'}
                      {slot.status === 'unlocked' && 'PROVISIONED'}
                    </span>
                  </div>
                </div>

                {isSlotActive && isPending && (
                  <input
                    type="checkbox"
                    checked={slot.selectedForBatch}
                    onChange={() => toggleSlotSelection(slot.portNumber)}
                    className="w-4 h-4 rounded bg-white border-slate-300 text-emerald-600 focus:ring-0 cursor-pointer"
                  />
                )}
              </div>

              {isSlotActive ? (
                <div className="mt-3 space-y-2.5">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 truncate" title={slot.modelName}>
                      {slot.modelName}
                    </h4>
                    <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 mt-0.5">
                      <span>SN: {slot.serialNumber}</span>
                      <span>•</span>
                      <span className="text-blue-600">{slot.manufacturer}</span>
                    </div>
                  </div>

                  <div className="text-[11px]">
                    <span className="text-slate-500 text-[10px] uppercase tracking-wider block">Target Package</span>
                    <code className="text-slate-700 font-mono text-[10px] truncate block bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                      {slot.setupPackage}
                    </code>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[10px] font-mono mb-1">
                      <span className="text-slate-600 truncate max-w-[170px]" title={slot.currentStepMessage}>
                        {slot.currentStepMessage}
                      </span>
                      {slot.latencyMs && (
                        <span className="text-emerald-700 font-bold shrink-0">{slot.latencyMs.toFixed(1)}ms</span>
                      )}
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          isProvisioned ? 'bg-emerald-500' : isRunning ? 'bg-blue-500 animate-pulse' : 'bg-amber-500'
                        }`}
                        style={{ width: `${slot.progressPercent}%` }}
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                    {isPending ? (
                      <button
                        type="button"
                        disabled={isBatchRunning}
                        onClick={() => executeStageOnDevice(slot.portNumber)}
                        className="flex-1 py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg transition-all flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Zap className="w-3.5 h-3.5 fill-current" />
                        <span>Run Stage</span>
                      </button>
                    ) : (
                      <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Done ({slot.provisionedAt})</span>
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => handleUnplugDevice(slot.portNumber)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                      title="Unbind slot"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-auto py-6 text-center space-y-3">
                  <div className="w-10 h-10 mx-auto rounded-full bg-white border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                    <Usb className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-xs font-semibold text-slate-600 block">Empty USB Port</span>
                    <span className="text-[11px] text-slate-400 block">Awaiting physical device</span>
                  </div>

                  <div className="pt-1 flex items-center justify-center">
                    <button
                      type="button"
                      onClick={() => handleScanOrPairLiveUsb(true)}
                      className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-lg border border-slate-200 transition-colors flex items-center gap-1 cursor-pointer shadow-2xs"
                    >
                      <Usb className="w-3.5 h-3.5 text-blue-600" />
                      <span>Pair Live USB</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Live ADB Execution Terminal */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        <div
          onClick={() => setIsTerminalExpanded(!isTerminalExpanded)}
          className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between cursor-pointer select-none"
        >
          <div className="flex items-center gap-2 text-xs font-mono">
            <Terminal className="w-4 h-4 text-blue-600" />
            <span className="font-bold text-slate-900">Hardware Batch Command Bus</span>
            <span className="text-slate-500">({batchTerminalLogs.length} events logged)</span>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setBatchTerminalLogs([]);
              }}
              className="text-[11px] text-slate-500 hover:text-slate-900"
            >
              Clear
            </button>
            {isTerminalExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </div>

        {isTerminalExpanded && (
          <div className="p-4 font-mono text-xs text-slate-700 space-y-1.5 max-h-60 overflow-y-auto bg-slate-50">
            {batchTerminalLogs.length === 0 ? (
              <div className="text-slate-400 italic">No hardware batch events yet. Click &apos;Bind Live USB / Host Phone(s)&apos; to begin.</div>
            ) : (
              batchTerminalLogs.map((log, idx) => (
                <div key={idx} className="leading-relaxed">
                  <span className={log.includes('SUCCESS') ? 'text-emerald-700 font-bold' : log.includes('ERROR') || log.includes('HARDWARE') ? 'text-rose-700' : 'text-slate-700'}>
                    {log}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
