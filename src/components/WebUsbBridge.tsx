/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import { ConnectedUsbDevice, OEMProfile, USBDevice } from '../types';
import { 
  Usb, 
  Smartphone, 
  Zap, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCw, 
  Play, 
  StopCircle,
  HelpCircle,
  ShieldCheck,
  ChevronRight,
  AlertTriangle,
  Copy,
  Check,
  Terminal,
  Wifi,
  ExternalLink,
  Info,
  Lock,
  Unlock,
  Radio
} from 'lucide-react';
import { getSafeNavigatorUsb, safeHex } from '../utils/universalUsbConnector';
import {
  formatHardwarePolicyError,
  requestUsbDeviceSafe,
} from '../utils/hardwarePolicyGuard';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { isRunningInsideIframe, recordConnectionEvent } from '../utils/connectionHistory';
import { getCombinedMobileUsbFilters, notifyUsbPlatformDetected } from '../utils/usbPlatformDetector';
import { WindowsDriverAutoClaimModal } from './WindowsDriverAutoClaimModal';

interface WebUsbBridgeProps {
  onPhysicalBootDetected: (device: ConnectedUsbDevice) => void;
  selectedProfile: OEMProfile;
  onNavigateTab?: (tab: any) => void;
}

// Common Android USB Vendor IDs
const ANDROID_VENDOR_IDS = [
  { vendorId: 0x18d1, name: 'Google (Pixel / AOSP)' },
  { vendorId: 0x04e8, name: 'Samsung Electronics' },
  { vendorId: 0x2717, name: 'Xiaomi / Redmi / POCO' },
  { vendorId: 0x2a70, name: 'OnePlus' },
  { vendorId: 0x22d9, name: 'OPPO / Realme' },
  { vendorId: 0x22b8, name: 'Motorola Mobility' },
  { vendorId: 0x05e0, name: 'Zebra Technologies' },
];

export const WebUsbBridge: React.FC<WebUsbBridgeProps> = ({
  onPhysicalBootDetected,
  selectedProfile,
  onNavigateTab,
}) => {
  const [isSupported, setIsSupported] = useState<boolean>(true);
  const [connectedDevices, setConnectedDevices] = useState<ConnectedUsbDevice[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [usbLogs, setUsbLogs] = useState<string[]>([]);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [isAttemptingHandshake, setIsAttemptingHandshake] = useState<boolean>(false);
  const [troubleshooterExpanded, setTroubleshooterExpanded] = useState<boolean>(true);
  const [isWinUsbModalOpen, setIsWinUsbModalOpen] = useState<boolean>(false);

  const appendLog = useCallback((msg: string) => {
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setUsbLogs(prev => [`[${timestamp}] ${msg}`, ...prev.slice(0, 50)]);
  }, []);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCmd(id);
    setTimeout(() => setCopiedCmd(null), 2000);
  };

  // Delegate real WebUSB open, claim, and ADB CNXN+RSA handshake to sharedWebUsbAdb so
  // the interface is never double-claimed or locked away from WebAdbConsole / UnifiedAdbStudio.
  const attemptOpenAndClaimDevice = useCallback(async (rawDevice: any): Promise<{
    success: boolean;
    status: ConnectedUsbDevice['status'];
    note: string;
  }> => {
    if (!rawDevice) {
      return { success: false, status: 'idle', note: 'No physical hardware object' };
    }

    const vidHex = safeHex(rawDevice.vendorId, 4);
    const pidHex = safeHex(rawDevice.productId, 4);
    const targetLabel = `${rawDevice.productName || 'Android Device'} (0x${vidHex}:0x${pidHex})`;

    try {
      appendLog(`[Handshake] Starting authenticated WebUSB ADB session for ${targetLabel}...`);
      const session = await sharedWebUsbAdb.connectAndAuthenticate(
        (statusMsg) => appendLog(`[ADB] ${statusMsg}`),
        false,
        rawDevice
      );

      const okNote = `Authenticated WebUSB ADB active (${session.productName} · ${session.banner.replace(/\0/g, '').trim() || 'CNXN OK'}).`;
      return {
        success: true,
        status: 'connected',
        note: okNote,
      };
    } catch (err: any) {
      const msg = err?.message || 'WebUSB handshake failed';
      appendLog(`[Handshake Error] ${msg}`);
      const lower = msg.toLowerCase();

      if (
        lower.includes('another program') ||
        lower.includes('locked') ||
        lower.includes('busy') ||
        lower.includes('claim') ||
        lower.includes('access denied') ||
        lower.includes('winusb') ||
        err?.name === 'SecurityError' ||
        err?.name === 'NetworkError'
      ) {
        return {
          success: false,
          status: 'interface_locked',
          note: msg,
        };
      }

      if (
        err?.name === 'NotAllowedError' ||
        lower.includes('rsa') ||
        lower.includes('allow usb debugging')
      ) {
        return {
          success: false,
          status: 'unauthorized',
          note: msg,
        };
      }

      return {
        success: false,
        status: 'paired_unclaimed',
        note: msg,
      };
    }
  }, [appendLog]);

  const refreshConnectedDevices = useCallback(async () => {
    const usb = getSafeNavigatorUsb();
    if (!usb) return;
    try {
      const devices = (await usb.getDevices?.()) || [];
      const activeSession = sharedWebUsbAdb.getSessionInfo();
      const mapped: ConnectedUsbDevice[] = [];

      for (const d of devices) {
        if (!d) continue;
        const isLiveSession =
          sharedWebUsbAdb.isConnected() &&
          activeSession &&
          activeSession.vendorId === d.vendorId &&
          activeSession.productId === d.productId &&
          (!d.serialNumber || activeSession.serialNumber === d.serialNumber);

        mapped.push({
          device: d,
          productName: d.productName || 'Android ADB Device',
          manufacturerName: d.manufacturerName || 'Android Vendor',
          vendorId: typeof d.vendorId === 'number' ? d.vendorId : 0,
          productId: typeof d.productId === 'number' ? d.productId : 0,
          serialNumber: d.serialNumber || 'SN-PAIRED',
          status: isLiveSession ? 'connected' : 'paired_unclaimed',
          diagnosticNote: isLiveSession
            ? `Authenticated WebUSB ADB active (${activeSession.banner.replace(/\0/g, '').trim() || 'CNXN OK'}).`
            : 'Device paired in browser. Click "Retry Handshake" to open pipe.'
        });
      }

      setConnectedDevices(mapped);
    } catch (err: any) {
      console.warn('Could not list USB devices:', err);
    }
  }, []);

  // Check browser support for WebUSB
  useEffect(() => {
    const usb = getSafeNavigatorUsb();
    if (!usb) {
      setIsSupported(false);
      appendLog('WebUSB API is not supported in this browser. (Use Chrome, Edge, Brave, or Opera).');
      return;
    }

    setIsSupported(true);
    appendLog('WebUSB Engine Ready. Listening for attached USB devices.');
    void refreshConnectedDevices();

    const handleConnect = async (event: any) => {
      try {
        const dev = event?.device;
        if (!dev) return;
        const detection = notifyUsbPlatformDetected(dev, 'usb_connect_event');
        appendLog(
          `Hardware device plugged in: ${dev?.productName || 'USB Device'} (${detection.platform.toUpperCase()} · ${detection.usbModeHint})`
        );

        if (detection.platform === 'ios') {
          appendLog('Detected Apple iOS/iPadOS hardware — routing workspace to iOS mode (skipping Android ADB claim).');
          return;
        }

        const claimResult = await attemptOpenAndClaimDevice(dev);

        const newDevice: ConnectedUsbDevice = {
          device: dev,
          productName: dev?.productName || 'Android Handset',
          manufacturerName: dev?.manufacturerName || selectedProfile.manufacturer,
          vendorId: typeof dev?.vendorId === 'number' ? dev.vendorId : 0x18d1,
          productId: typeof dev?.productId === 'number' ? dev.productId : 0x4ee7,
          serialNumber: dev?.serialNumber || `USB-${safeHex(dev?.vendorId, 4)}-${Date.now().toString(16).slice(-4).toUpperCase()}`,
          status: claimResult.status,
          diagnosticNote: claimResult.note,
        };

        setConnectedDevices(prev => [newDevice, ...prev.filter(d => d.serialNumber !== newDevice.serialNumber)]);
        onPhysicalBootDetected(newDevice);
      } catch (err: any) {
        appendLog(`USB connect handler error: ${err?.message || 'Blocked by browser'}`);
      }
    };

    const handleDisconnect = (event: any) => {
      appendLog(`Hardware device unplugged: ${event?.device?.productName || 'Device'}`);
      void refreshConnectedDevices();
    };

    try {
      usb.addEventListener?.('connect', handleConnect);
      usb.addEventListener?.('disconnect', handleDisconnect);
    } catch {
      // Ignore listener restrictions
    }

    return () => {
      try {
        usb.removeEventListener?.('connect', handleConnect);
        usb.removeEventListener?.('disconnect', handleDisconnect);
      } catch {
        // ignore
      }
    };
  }, [selectedProfile, onPhysicalBootDetected, appendLog, attemptOpenAndClaimDevice, refreshConnectedDevices]);

  // Request user to select a physical Android phone from the browser's native USB picker
  const requestPhysicalUsbDevice = async () => {
    setErrorMessage(null);
    const usb = getSafeNavigatorUsb();
    if (!usb) {
      setErrorMessage('WebUSB is not supported in this browser engine.');
      return;
    }

    try {
      appendLog('Opening native browser USB pairing picker...');
      const device = await requestUsbDeviceSafe(usb, {
        filters: getCombinedMobileUsbFilters()
      });

      const detection = notifyUsbPlatformDetected(device, 'webusb_bridge_picker');
      appendLog(
        `Browser paired with hardware: ${device.productName || detection.deviceLabel} (${detection.platform.toUpperCase()} · ${detection.usbModeHint})`
      );

      if (detection.platform === 'ios') {
        setIsAttemptingHandshake(false);
        appendLog('Apple iOS/iPadOS device detected — automatically switched app to iOS toolkit.');
        return;
      }

      setIsAttemptingHandshake(true);
      const claimResult = await attemptOpenAndClaimDevice(device);
      setIsAttemptingHandshake(false);

      const newDev: ConnectedUsbDevice = {
        device,
        productName: device.productName || `${selectedProfile.name} Phone`,
        manufacturerName: device.manufacturerName || selectedProfile.manufacturer,
        vendorId: device.vendorId,
        productId: device.productId,
        serialNumber: device.serialNumber || `PHYSICAL-${Date.now().toString().slice(-4)}`,
        status: claimResult.status,
        diagnosticNote: claimResult.note,
      };

      setConnectedDevices(prev => [newDev, ...prev.filter(d => d.serialNumber !== newDev.serialNumber)]);
      
      // Notify parent that phone was connected/powered on
      onPhysicalBootDetected(newDev);
    } catch (err: any) {
      setIsAttemptingHandshake(false);
      if (err?.name === 'NotFoundError') {
        appendLog('USB Device selection was canceled by user.');
        recordConnectionEvent({
          plane: 'adb',
          action: 'WebUSB Device Picker',
          outcome: 'cancelled',
          target: 'Android USB',
          errorName: 'NotFoundError',
          message: 'USB device picker closed without selecting a device.',
        });
      } else {
        const friendly = formatHardwarePolicyError(err, 'WebUSB');
        setErrorMessage(friendly);
        appendLog(`Error: ${friendly}`);
        recordConnectionEvent({
          plane: 'adb',
          action: 'WebUSB Device Picker',
          target: 'Android USB',
          errorName: err?.name || 'WebUsbError',
          message: err?.message || 'Failed to connect via WebUSB.',
        });
      }
    }
  };

  // Re-run the handshake on an already paired device
  const retryDeviceHandshake = async (dev: ConnectedUsbDevice) => {
    if (!dev.device) return;
    setIsAttemptingHandshake(true);
    appendLog(`Retrying connection handshake on ${dev.productName}...`);
    const result = await attemptOpenAndClaimDevice(dev.device);
    setIsAttemptingHandshake(false);

    setConnectedDevices(prev => prev.map(d => {
      if (d.serialNumber === dev.serialNumber) {
        return {
          ...d,
          status: result.status,
          diagnosticNote: result.note
        };
      }
      return d;
    }));

    if (result.success) {
      onPhysicalBootDetected({ ...dev, status: 'connected' });
    }
  };

  const removeDevice = async (serial?: string) => {
    await sharedWebUsbAdb.disconnect().catch(() => {});
    setConnectedDevices(prev => prev.filter(d => d.serialNumber !== serial));
    appendLog(`Device ${serial} disconnected and USB interface released.`);
  };

  const hasPairedUnclaimed = connectedDevices.some(d =>
    d.status === 'paired_unclaimed' || d.status === 'interface_locked' || d.status === 'unauthorized'
  );

  return (
    <div className="space-y-6">
      {/* Top Banner & Status */}
      <div className="p-5 rounded-2xl border bg-white border-slate-200 shadow-sm text-slate-900">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border bg-blue-50 border-blue-200 text-blue-600">
              <Usb className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-blue-600">PowerStage Pro WebUSB</span>
                <span aria-hidden="true">·</span>
                <span>Direct Hardware Bridge</span>
                <span aria-hidden="true">·</span>
                <span className={isSupported ? 'text-emerald-600 font-semibold' : 'text-amber-600'}>
                  {isSupported ? 'WebUSB API Ready' : 'Browser API Unsupported'}
                </span>
              </div>
              <h3 className="text-base sm:text-lg font-bold tracking-tight mt-0.5 text-slate-900">
                Physical Android USB Auto-Detect &amp; Interface Link
              </h3>
              <p className="text-xs mt-1 max-w-2xl text-slate-600">
                Connect any Android phone via USB-C to inspect hardware descriptors, monitor boot events, and trigger automated setup wizard staging directly from the browser.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              onClick={() => setIsWinUsbModalOpen(true)}
              className="px-3.5 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              <span>Linux USB udev</span>
            </button>
            <button
              onClick={requestPhysicalUsbDevice}
              disabled={!isSupported || isAttemptingHandshake}
              className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center gap-2 cursor-pointer active:scale-95"
            >
              <Usb className={`w-4 h-4 ${isAttemptingHandshake ? 'animate-spin' : ''}`} />
              <span>{isAttemptingHandshake ? 'Connecting...' : 'Connect Physical Phone'}</span>
            </button>
          </div>
        </div>

        {isRunningInsideIframe() && (
          <div className="mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <span>
              <strong>Preview Iframe Detected:</strong> If Chrome blocks USB claiming or shows <code className="font-mono">SecurityError</code>, launch PowerStage Pro in a standalone Chrome tab.
            </span>
            <a
              href={typeof window !== 'undefined' ? window.location.href : '/'}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Full Chrome Tab</span>
            </a>
          </div>
        )}

        {errorMessage && (
          <div className="mt-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      {/* DEDICATED TROUBLESHOOTING CARD: "PAIRED BUT NOT CONNECTING" */}
      <div className={`p-5 rounded-2xl border transition-all ${
        hasPairedUnclaimed
          ? 'border-amber-300 bg-amber-50 shadow-sm'
          : 'bg-white border-slate-200 shadow-sm'
      }`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-amber-100 text-amber-700 border border-amber-200 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-slate-900">
                  Why does it say &ldquo;Paired&rdquo; but won&apos;t connect?
                </h4>
                {hasPairedUnclaimed && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold uppercase tracking-wider">
                    Action Required
                  </span>
                )}
              </div>
              <p className="text-xs mt-1 text-slate-600">
                When Chrome shows <strong>"Paired"</strong>, the browser has permission to view the hardware, but Android has not opened the active ADB communication pipe yet. Follow these 4 quick fixes:
              </p>
            </div>
          </div>

          <button
            onClick={() => setTroubleshooterExpanded(!troubleshooterExpanded)}
            className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer shrink-0"
          >
            {troubleshooterExpanded ? 'Hide Steps' : 'Show 4 Fixes'}
          </button>
        </div>

        {troubleshooterExpanded && (
          <div className="mt-4 pt-4 border-t border-amber-200 grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
            
            {/* Step 1: Phone Screen Unlock & Authorization */}
            <div className="p-3.5 rounded-xl border flex flex-col justify-between bg-white border-amber-200">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-amber-700">
                  <span className="w-5 h-5 rounded-full bg-amber-100 flex items-center justify-center text-[11px] font-mono">1</span>
                  <span>Unlock Phone &amp; Grant RSA Prompt</span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600">
                  Ensure your phone screen is <strong>unlocked</strong>. Look for a popup prompt on the phone screen: <em>"Allow USB debugging from this computer?"</em> Check <strong>"Always allow"</strong> and tap <strong>Allow</strong>.
                </p>
              </div>
              <div className="mt-3 text-[10px] text-slate-500 italic">
                Tip: If no popup appears, unplug and plug the cable back in, or toggle USB Debugging OFF and ON in Developer Options.
              </div>
            </div>

            {/* Step 2: Switch USB Mode */}
            <div className="p-3.5 rounded-xl border flex flex-col justify-between bg-white border-amber-200">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-amber-700">
                  <span className="w-5 h-5 rounded-full bg-amber-100 flex items-center justify-center text-[11px] font-mono">2</span>
                  <span>Change USB Mode from "Charging Only"</span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600">
                  Swipe down your phone's notification shade. Tap <strong>"Charging this device via USB"</strong> and switch it to <strong>"File Transfer / Android Auto"</strong> (MTP) or <strong>"MIDI / PTP"</strong>. Many Android builds disable the ADB endpoint while in Charging mode.
                </p>
              </div>
              <div className="mt-3 text-[10px] text-slate-500 italic">
                Samsung &amp; Pixel devices require MTP or PTP mode to expose the ADB USB interface to WebUSB.
              </div>
            </div>

            {/* Step 3: Local PC Daemon Conflict */}
            <div className="p-3.5 rounded-xl border flex flex-col justify-between bg-white border-amber-200">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-amber-700">
                  <span className="w-5 h-5 rounded-full bg-amber-100 flex items-center justify-center text-[11px] font-mono">3</span>
                  <span>Stop Conflicting Computer Programs</span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600">
                  Only one software can control the USB port at a time. If you have <strong>Android Studio</strong>, <strong>Vysor</strong>, <strong>Scrcpy</strong>, <strong>Samsung Smart Switch</strong>, or terminal <code>adb</code> running on your PC, it locks the port from the browser.
                </p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <span className="text-[10px] text-slate-500 font-mono">Run in PC terminal:</span>
                <button
                  onClick={() => handleCopy('adb kill-server', 'adb-kill')}
                  className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-blue-700 font-mono text-[10px] border border-slate-300 flex items-center gap-1 cursor-pointer"
                >
                  {copiedCmd === 'adb-kill' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>adb kill-server</span>
                </button>
              </div>
            </div>

            {/* Step 4: Alternatives (WebADB Wireless or Standalone Script) */}
            <div className="p-3.5 rounded-xl border flex flex-col justify-between bg-white border-amber-200">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-blue-700">
                  <span className="w-5 h-5 rounded-full bg-blue-100 flex items-center justify-center text-[11px] font-mono">4</span>
                  <span>Seamless Fallback: WebADB or Script</span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600">
                  If your computer's OS or USB drivers restrict direct browser USB claiming, you can work without WebUSB entirely with zero loss of features:
                </p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                {onNavigateTab && (
                  <button
                    onClick={() => onNavigateTab('webadb')}
                    className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[10px] flex items-center gap-1 cursor-pointer shadow-xs"
                  >
                    <Wifi className="w-3 h-3" />
                    <span>Try Wireless WebADB</span>
                  </button>
                )}
                {onNavigateTab && (
                  <button
                    onClick={() => onNavigateTab('scripts')}
                    className="px-2.5 py-1 rounded-lg font-semibold text-[10px] border bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Terminal className="w-3 h-3" />
                    <span>1-Click Scripts</span>
                  </button>
                )}
              </div>
            </div>

          </div>
        )}
      </div>

      {/* Connected Devices Table */}
      <div className="rounded-2xl border overflow-hidden bg-white border-slate-200 shadow-sm">
        <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              Attached Hardware Endpoints ({connectedDevices.length})
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Real-time ADB USB descriptor and hardware transport status
            </p>
          </div>

          <button
            onClick={refreshConnectedDevices}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Refresh USB devices"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {connectedDevices.length === 0 ? (
          <div className="p-8 text-center">
            <Smartphone className="w-10 h-10 text-slate-400 mx-auto mb-2" />
            <p className="text-xs font-bold text-slate-800">No USB Devices Attached</p>
            <p className="text-[11px] mt-1 max-w-md mx-auto text-slate-500">
              Plug in an Android phone with USB debugging turned ON, then click <strong>&ldquo;Connect Physical Phone&rdquo;</strong> to open the browser device selector.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {connectedDevices.map((dev) => {
              const isLocked = dev.status === 'interface_locked';
              const isUnauthorized = dev.status === 'unauthorized';
              const isConnected = dev.status === 'connected' || dev.status === 'boot_detected';

              return (
                <div key={dev.serialNumber} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50 transition-colors">
                  <div className="flex items-start gap-3">
                    <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      isConnected
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                        : isLocked
                          ? 'bg-rose-50 border-rose-200 text-rose-600'
                          : 'bg-amber-50 border-amber-200 text-amber-600'
                    }`}>
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{dev.productName}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider font-mono border ${
                          isConnected
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : isLocked
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                          {isConnected ? 'Connected & Active' : isLocked ? 'Port Locked (PC Conflict)' : isUnauthorized ? 'Unauthorized on Phone' : 'Paired (Pending Pipe)'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 mt-1">
                        <span>Serial: <code className="font-mono text-blue-700">{dev.serialNumber}</code></span>
                        <span aria-hidden="true">·</span>
                        <span>Vendor ID: <code className="font-mono text-slate-700">0x{safeHex(dev.vendorId, 4)}</code></span>
                        <span aria-hidden="true">·</span>
                        <span>Product ID: <code className="font-mono text-slate-700">0x{safeHex(dev.productId, 4)}</code></span>
                      </div>

                      {dev.diagnosticNote && (
                        <div className={`mt-2 p-2 rounded-lg text-[11px] border flex items-center gap-2 ${
                          isConnected
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : isLocked
                              ? 'bg-rose-50 text-rose-800 border-rose-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}>
                          <Info className="w-3.5 h-3.5 shrink-0" />
                          <span>{dev.diagnosticNote}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                    {!isConnected && (
                      <button
                        onClick={() => retryDeviceHandshake(dev)}
                        disabled={isAttemptingHandshake}
                        className="px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-lg shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                        title="Re-open USB pipe and claim ADB interface"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isAttemptingHandshake ? 'animate-spin' : ''}`} />
                        <span>Retry Handshake</span>
                      </button>
                    )}

                    <button
                      onClick={() => onPhysicalBootDetected(dev)}
                      className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors cursor-pointer"
                    >
                      Trigger Staging Prompt
                    </button>

                    <button
                      onClick={() => removeDevice(dev.serialNumber)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* USB Communication Log */}
      <div className="rounded-2xl border p-4 bg-white border-slate-200 shadow-sm">
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5 text-blue-600" />
            <span>WebUSB Protocol Diagnostic Stream</span>
          </h4>
          <span className="text-[10px] text-slate-500 font-mono">Buffer: {usbLogs.length} frames</span>
        </div>
        <div className="bg-slate-50 rounded-xl p-3 font-mono text-[11px] text-slate-800 h-40 overflow-y-auto space-y-1 border border-slate-200">
          {usbLogs.length === 0 ? (
            <div className="text-slate-500 italic">No events logged yet. Connect a physical phone to inspect USB frames.</div>
          ) : (
            usbLogs.map((log, idx) => (
              <div key={idx} className="leading-relaxed px-1 rounded">
                {log}
              </div>
            ))
          )}
        </div>
      </div>
      <WindowsDriverAutoClaimModal
        isOpen={isWinUsbModalOpen}
        onClose={() => setIsWinUsbModalOpen(false)}
        onLogTelemetry={(_level, msg) => appendLog(`[WinUSB] ${msg}`)}
      />
    </div>
  );
};
