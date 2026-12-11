/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Smartphone,
  Usb,
  Unlink,
  ShieldCheck,
  Lock,
  Sparkles,
  Terminal,
  RefreshCw,
  HardDrive,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Scale,
  Server,
  Wifi,
  Download,
  Zap,
  Copy,
  Check,
} from 'lucide-react';
import {
  AppleDeviceRecord,
  sharedAppleUsbmuxd,
  parseIdeviceInfoOutput,
  buildIpadMobileConfigProfile,
  inferAppleModelFromPid,
} from '../utils/appleUsbmuxdProtocol';
import {
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
  HostBridgeStatus,
} from '../utils/dualPlaneCommandBus';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { useNotifications } from '../contexts/NotificationContext';
import { TelemetryEvent } from '../types';
import { TelemetryLog } from './TelemetryLog';

interface IosStagingHubProps {
  hostViewMode?: 'mobile' | 'desktop';
  telemetryEvents: TelemetryEvent[];
  onClearTelemetry: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
  onOpenAppleIosModal: () => void;
  onOpenItunesUnpairModal: () => void;
  onOpenCommandBus?: () => void;
  onOpenCopilot?: () => void;
  onOpenLegalDisclaimer: () => void;
}

const INITIAL_APPLE_RECORD: AppleDeviceRecord = {
  productType: 'No Device Connected',
  deviceName: 'Unpaired Apple Device',
  productVersion: 'Pending USB / Bridge',
  buildVersion: '—',
  udid: 'Pending',
  serialNumber: '',
  imei: 'Pending',
  ecid: 'Pending',
  isPasswordProtected: false,
  isTrustedHostAttached: false,
  activationState: undefined,
  fmiStatus: undefined,
  hostId: 'Pending',
  wifiSyncEnabled: false,
  itunesHostName: 'None',
  mdmSupervised: false,
  pairingRecordCount: 0,
};

export const IosStagingHub: React.FC<IosStagingHubProps> = ({
  hostViewMode = 'desktop',
  telemetryEvents,
  onClearTelemetry,
  onLogTelemetry,
  onOpenAppleIosModal,
  onOpenItunesUnpairModal,
  onOpenCommandBus,
  onOpenCopilot,
  onOpenLegalDisclaimer,
}) => {
  const { notify } = useNotifications();
  const [isConnected, setIsConnected] = useState<boolean>(() =>
    sharedAppleUsbmuxd.isConnected()
  );
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isRunningBridge, setIsRunningBridge] = useState<boolean>(false);
  const [bridgeStatus, setBridgeStatus] = useState<HostBridgeStatus | null>(null);
  const [deviceRecord, setDeviceRecord] = useState<AppleDeviceRecord>(
    INITIAL_APPLE_RECORD
  );
  const [statusNotice, setStatusNotice] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);

  // Zero-Cable iPad .mobileconfig Quick Provisioning Form
  const [wifiSsid, setWifiSsid] = useState<string>('');
  const [wifiPassword, setWifiPassword] = useState<string>('');
  const [orgName, setOrgName] = useState<string>('PowerStage Enterprise');
  const [mdmServerUrl, setMdmServerUrl] = useState<string>('');
  const [includeWebClip, setIncludeWebClip] = useState<boolean>(true);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setIsConnected(sharedAppleUsbmuxd.isConnected());
    void (async () => {
      const cfg = loadHostBridgeConfig();
      const status = await pingHostBridge(cfg, { silent: true });
      if (active) setBridgeStatus(status);
    })();

    const handleUsbEvent = () => {
      const active = sharedAppleUsbmuxd.isConnected();
      setIsConnected(active);
      if (!active && deviceRecord.transportMode !== 'host_bridge') {
        setDeviceRecord(INITIAL_APPLE_RECORD);
      }
    };
    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
      if (usb?.addEventListener) {
        usb.addEventListener('connect', handleUsbEvent);
        usb.addEventListener('disconnect', handleUsbEvent);
      }
    } catch {
      usb = null;
    }
    return () => {
      active = false;
      try {
        if (usb?.removeEventListener) {
          usb.removeEventListener('connect', handleUsbEvent);
          usb.removeEventListener('disconnect', handleUsbEvent);
        }
      } catch {
        // ignore
      }
    };
  }, []);

  const copyCommand = async (cmd: string, key: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(key);
      setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      // ignore
    }
  };

  /**
   * Fast Path A: Provision iPad via Host `usbmuxd` / `libimobiledevice` Companion Bridge
   * Works smoothly WITHOUT stopping OS usbmuxd / Apple Mobile Device Service.
   */
  const runBridgeIpadCommand = async (
    label: string,
    command: string,
    onSuccess?: (stdout: string) => void
  ) => {
    setIsRunningBridge(true);
    setStatusNotice(null);
    try {
      const cfg = loadHostBridgeConfig();
      const status = await pingHostBridge(cfg);
      setBridgeStatus(status);
      if (!status.online) {
        const msg =
          status.error ||
          'Local Host Companion (powerstage-host-bridge.mjs) is offline at 127.0.0.1:8765. Open Direct Inject -> Host Bridge to start it, or use the Zero-Cable .mobileconfig Generator below.';
        setStatusNotice({ kind: 'error', text: msg });
        notify({ type: 'warning', title: 'Host Bridge Offline', message: msg, category: 'iPad Usbmux' });
        return;
      }

      const res = await executeHostBridgeCommand(cfg, command);
      if (!res.ok) {
        const errOut = (res.stderr || res.error || res.stdout || `Exit code ${res.exitCode}`).trim();
        setStatusNotice({ kind: 'error', text: `${label}: ${errOut}` });
        onLogTelemetry?.('warn', `${label} failed: ${errOut}`, command);
        notify({ type: 'error', title: `${label} failed`, message: errOut, category: 'iPad Usbmux' });
        return;
      }

      onSuccess?.(res.stdout || '');
      const cleanOut = (res.stdout || 'Completed successfully.').trim().split('\n').slice(0, 3).join(' · ');
      setStatusNotice({ kind: 'info', text: `${label}: ${cleanOut}` });
      onLogTelemetry?.('success', `${label}: ${cleanOut}`, command);
      notify({ type: 'success', title: label, message: cleanOut, category: 'iPad Usbmux' });
    } finally {
      setIsRunningBridge(false);
    }
  };

  const handleFastDetectIpadViaBridge = async () => {
    await runBridgeIpadCommand('Read iPad (usbmuxd)', 'ideviceinfo', (stdout) => {
      const parsed = parseIdeviceInfoOutput(stdout);
      setDeviceRecord(parsed);
      setIsConnected(Boolean(parsed.udid || parsed.serialNumber || parsed.productType));
    });
  };

  const handlePairIpadViaBridge = async () => {
    await runBridgeIpadCommand('Trust / Pair iPad', 'idevicepair pair && ideviceinfo', (stdout) => {
      if (stdout.includes('ProductType:') || stdout.includes('UniqueDeviceID:')) {
        const parsed = parseIdeviceInfoOutput(stdout);
        setDeviceRecord(parsed);
        setIsConnected(true);
      }
    });
  };

  const handleActivateIpadViaBridge = async () => {
    await runBridgeIpadCommand('Activate iPad', 'ideviceactivation activate && ideviceinfo', (stdout) => {
      if (stdout.includes('ActivationState:')) {
        const parsed = parseIdeviceInfoOutput(stdout);
        setDeviceRecord(parsed);
      }
    });
  };

  const handlePrepareIpadCfgutil = async () => {
    await runBridgeIpadCommand(
      'Apple Configurator Skip-Setup Prepare',
      'cfgutil prepare --skip-language --skip-region --skip-all-panes || ideviceinfo'
    );
  };

  /**
   * Fast Path B: Zero-Cable iPad `.mobileconfig` Profile Generator
   */
  const handleDownloadMobileConfig = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.app';
    if (!wifiSsid.trim() && !includeWebClip && !mdmServerUrl.trim()) {
      notify({
        type: 'warning',
        title: 'Add a payload first',
        message: 'Enter a Wi-Fi SSID, check PowerStage WebClip, or add an MDM Server URL.',
        category: 'iPad Profile',
      });
      return;
    }

    const xml = buildIpadMobileConfigProfile({
      profileName: `${orgName || 'PowerStage'} iPad Staging`,
      orgName: orgName || 'PowerStage Pro',
      wifiSsid: wifiSsid.trim() || undefined,
      wifiPassword: wifiPassword || undefined,
      wifiEncryption: wifiPassword ? 'WPA2' : 'None',
      webClipLabel: includeWebClip ? 'PowerStage' : undefined,
      webClipUrl: includeWebClip ? origin : undefined,
      mdmServerUrl: mdmServerUrl.trim() || undefined,
    });

    downloadBlob(xml, 'PowerStage_iPad_Provisioning.mobileconfig', 'application/x-apple-aspen-config');
    const summary = `Downloaded PowerStage_iPad_Provisioning.mobileconfig (${wifiSsid ? `Wi-Fi: ${wifiSsid}` : 'WebClip/MDM'}). AirDrop or open on iPad -> Settings -> General -> VPN & Device Management.`;
    setStatusNotice({ kind: 'info', text: summary });
    onLogTelemetry?.('success', summary, 'buildIpadMobileConfigProfile()');
    notify({ type: 'success', title: 'iPad .mobileconfig Ready', message: summary, category: 'iPad Profile' });
  };

  /**
   * Fast Path C: Direct WebUSB usbmux (`0xFF/0xFE/0x02` multi-config scan)
   */
  const handleConnectAppleUsb = async () => {
    setIsConnecting(true);
    setStatusNotice(null);
    try {
      const dev = await sharedAppleUsbmuxd.requestDevice();
      // Immediately reflect real USB descriptor metadata before claim attempt
      setDeviceRecord((prev) => ({
        ...prev,
        productType: inferAppleModelFromPid(dev.productId, dev.productName),
        deviceName: dev.productName || 'Apple iPad / iPhone',
        serialNumber: dev.serialNumber || prev.serialNumber,
        transportMode: 'usb_descriptor_only',
      }));

      await sharedAppleUsbmuxd.openAndClaim(dev);
      await sharedAppleUsbmuxd.sendUsbmuxdListen();
      await sharedAppleUsbmuxd.connectToLockdown();
      const queried = await sharedAppleUsbmuxd.queryLockdownAllValues();
      setDeviceRecord(queried);
      setIsConnected(true);
      const summary = `Connected ${queried.productType || 'Apple iPad/iOS'} (${
        queried.productVersion || 'USB Active'
      }) over WebUSB usbmux.`;
      setStatusNotice({ kind: 'info', text: summary });
      onLogTelemetry?.('success', summary, 'usbmux 0xFF/0xFE/0x02 -> lockdownd');
      notify({ type: 'success', title: 'Apple WebUSB Connected', message: summary, category: 'iPad Usbmux' });
    } catch (err: any) {
      const reason =
        err?.message ||
        'No physical Apple device (VID 0x05AC) could be claimed via raw WebUSB.';
      setIsConnected(false);
      setStatusNotice({ kind: 'error', text: reason });
      onLogTelemetry?.('warn', `Apple WebUSB notice: ${reason}`);
      notify({
        type: 'warning',
        title: 'WebUSB usbmux locked by OS driver',
        message: 'Use "1-Click Host Bridge (ideviceinfo)" or "Download iPad .mobileconfig" right below to provision your iPad immediately.',
        category: 'iPad Usbmux',
      });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleRefreshLockdown = async () => {
    if (deviceRecord.transportMode === 'host_bridge') {
      await handleFastDetectIpadViaBridge();
      return;
    }
    if (!sharedAppleUsbmuxd.isConnected()) {
      await handleConnectAppleUsb();
      return;
    }
    setIsConnecting(true);
    setStatusNotice(null);
    try {
      const queried = await sharedAppleUsbmuxd.queryLockdownAllValues();
      setDeviceRecord(queried);
      setStatusNotice({
        kind: 'info',
        text: `Refreshed Lockdown values for ${queried.deviceName || queried.productType}.`,
      });
      onLogTelemetry?.('info', 'Refreshed iOS Lockdown telemetry over WebUSB.');
    } catch (err: any) {
      const reason = err?.message || 'Could not query Lockdown service.';
      setStatusNotice({ kind: 'error', text: reason });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisableWifiSync = async () => {
    if (deviceRecord.transportMode === 'host_bridge') {
      await runBridgeIpadCommand(
        'Disable Wi-Fi Sync',
        'idevicesetvalue -d com.apple.mobile.wireless_lockdown EnableWifiSync false'
      );
      return;
    }
    if (!sharedAppleUsbmuxd.isConnected()) {
      setStatusNotice({
        kind: 'error',
        text: 'Connect your iPad via Host Bridge or WebUSB first to disable iTunes Wi-Fi Sync.',
      });
      return;
    }
    setIsConnecting(true);
    setStatusNotice(null);
    try {
      await sharedAppleUsbmuxd.disableItunesWifiSync();
      setDeviceRecord((prev) => ({ ...prev, wifiSyncEnabled: false }));
      setStatusNotice({
        kind: 'info',
        text: 'Disabled iTunes Wi-Fi Sync (EnableWifiSync=false) via lockdownd.',
      });
      onLogTelemetry?.(
        'success',
        'Disabled iTunes Wi-Fi Sync via WebUSB lockdownd.',
        'SetValue com.apple.mobile.wireless_lockdown EnableWifiSync=false'
      );
    } catch (err: any) {
      setStatusNotice({
        kind: 'error',
        text: err?.message || 'Failed to update Wi-Fi Sync setting.',
      });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnectUsb = async () => {
    await sharedAppleUsbmuxd.close();
    setIsConnected(false);
    setDeviceRecord(INITIAL_APPLE_RECORD);
    setStatusNotice({
      kind: 'info',
      text: 'Apple WebUSB usbmuxd session closed.',
    });
    onLogTelemetry?.('info', 'Closed Apple WebUSB usbmuxd session.');
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-3xl p-6 sm:p-8 bg-white border border-slate-200 shadow-sm">
        <div className="relative z-10 max-w-4xl mx-auto flex flex-col items-center text-center">
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-600 mb-2">
            <span className="font-medium text-slate-900">
              iPad &amp; iOS Rapid Provisioning
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-semibold text-blue-600">
              usbmux 0xFF/0xFE/0x02 · Host Bridge · .mobileconfig
            </span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900">
            iPad &amp; iOS Fast Staging Hub
          </h1>

          <p className="text-sm max-w-2xl text-slate-600 leading-relaxed mt-2">
            Because macOS/Windows <code className="font-mono text-slate-800">usbmuxd</code> locks raw browser WebUSB, use <strong>Host Bridge (libimobiledevice)</strong> or <strong>Zero-Cable .mobileconfig</strong> below to provision your iPad in seconds — or probe fixed multi-config WebUSB directly.
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleFastDetectIpadViaBridge()}
              disabled={isRunningBridge}
              className="min-h-[42px] px-4 py-2 rounded-xl font-semibold text-sm shadow-sm transition-all flex items-center gap-2 cursor-pointer active:scale-95 whitespace-nowrap bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white"
            >
              <Server className={`w-4 h-4 ${isRunningBridge ? 'animate-spin' : ''}`} />
              <span>{isRunningBridge ? 'Querying iPad...' : 'Fast Read iPad (Host usbmuxd)'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handlePairIpadViaBridge()}
              disabled={isRunningBridge}
              className="min-h-[42px] px-4 py-2 rounded-xl font-semibold text-sm border bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Pair / Trust iPad</span>
            </button>

            <button
              type="button"
              onClick={() => void handleConnectAppleUsb()}
              disabled={isConnecting}
              className="min-h-[42px] px-4 py-2 rounded-xl font-semibold text-sm border transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap bg-white hover:bg-slate-50 text-slate-900 border-slate-300"
            >
              <Usb className={`w-4 h-4 text-slate-600 ${isConnecting ? 'animate-spin' : ''}`} />
              <span>{isConnecting ? 'Scanning USB Configs...' : 'Probe Raw WebUSB'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenItunesUnpairModal}
              className="min-h-[42px] px-4 py-2 rounded-xl font-semibold text-sm border transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap bg-white hover:bg-slate-50 text-slate-800 border-slate-200"
            >
              <Unlink className="w-4 h-4 text-slate-600" />
              <span>iTunes Unpair</span>
            </button>

            {isConnected && sharedAppleUsbmuxd.isConnected() && (
              <button
                type="button"
                onClick={() => void handleDisconnectUsb()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl font-semibold text-xs border bg-white hover:bg-slate-50 text-slate-700 border-slate-200 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
                <span>Disconnect USB</span>
              </button>
            )}

            {onOpenCommandBus && (
              <button
                type="button"
                onClick={onOpenCommandBus}
                className="min-h-[42px] px-3.5 py-2 rounded-xl font-semibold text-sm border bg-white text-slate-800 border-slate-200 hover:bg-slate-50 transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Terminal className="w-4 h-4 text-slate-600" />
                <span>Command Bar</span>
              </button>
            )}

            {onOpenCopilot && (
              <button
                type="button"
                onClick={onOpenCopilot}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm shadow-xs transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4" />
                <span>AI Copilot</span>
              </button>
            )}
          </div>

          {statusNotice && (
            <div
              className={`mt-5 max-w-3xl text-xs px-4 py-3 rounded-xl border flex items-start gap-2.5 text-left ${
                statusNotice.kind === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : 'bg-blue-50 border-blue-200 text-blue-900'
              }`}
            >
              {statusNotice.kind === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              )}
              <span>{statusNotice.text}</span>
            </div>
          )}

          <div className="mt-6 pt-4 border-t border-slate-200 w-full flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    bridgeStatus?.online ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                <span>
                  Host Bridge:{' '}
                  <strong className="text-slate-900">
                    {bridgeStatus?.online
                      ? `Online (${bridgeStatus.platform || 'local'})`
                      : 'Offline (Optional for .mobileconfig)'}
                  </strong>
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <code className="font-mono text-slate-700">
                com.apple.mobile.lockdownd (TCP 62078)
              </code>
            </div>

            <button
              type="button"
              onClick={onOpenLegalDisclaimer}
              className="text-slate-600 hover:text-slate-900 flex items-center gap-1 cursor-pointer font-medium"
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Policy &amp; Disclaimer</span>
            </button>
          </div>
        </div>
      </section>

      {/* FAST iPAD PROVISIONING WORKBENCH: 2-Column Express Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Track 1: Host Usbmuxd & libimobiledevice Quick Actions */}
        <section className="lg:col-span-6 rounded-3xl p-6 bg-white border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
                <Zap className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Track 1 · Express USB Provisioning (via OS usbmuxd)
                </h2>
                <p className="text-xs text-slate-500">
                  Uses native Apple usbmuxd + libimobiledevice so Finder/iTunes never blocks USB.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => void handleFastDetectIpadViaBridge()}
              disabled={isRunningBridge}
              className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-left transition-colors cursor-pointer"
            >
              <div className="font-bold text-slate-900">1. Detect &amp; Read iPad</div>
              <div className="text-[11px] text-slate-500 font-mono mt-0.5">ideviceinfo</div>
            </button>

            <button
              type="button"
              onClick={() => void handlePairIpadViaBridge()}
              disabled={isRunningBridge}
              className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-left transition-colors cursor-pointer"
            >
              <div className="font-bold text-slate-900">2. Prompt Trust &amp; Pair</div>
              <div className="text-[11px] text-slate-500 font-mono mt-0.5">idevicepair pair</div>
            </button>

            <button
              type="button"
              onClick={() => void handleActivateIpadViaBridge()}
              disabled={isRunningBridge}
              className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-left transition-colors cursor-pointer"
            >
              <div className="font-bold text-slate-900">3. Activate iPad</div>
              <div className="text-[11px] text-slate-500 font-mono mt-0.5">ideviceactivation activate</div>
            </button>

            <button
              type="button"
              onClick={() => void handlePrepareIpadCfgutil()}
              disabled={isRunningBridge}
              className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 text-left transition-colors cursor-pointer"
            >
              <div className="font-bold text-slate-900">4. Skip Setup Assistant</div>
              <div className="text-[11px] text-slate-500 font-mono mt-0.5">cfgutil prepare</div>
            </button>
          </div>

          {/* Quick Linux Host Setup One-Liners */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-[11px]">
            <div className="font-semibold text-slate-800">
              Need libimobiledevice or raw WebUSB access on your Linux workstation?
            </div>
            <div className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-slate-800">
              <span className="truncate">sudo apt install -y libimobiledevice6 libimobiledevice-utils usbmuxd &amp;&amp; idevice_id -l</span>
              <button
                type="button"
                onClick={() =>
                  void copyCommand(
                    'sudo apt install -y libimobiledevice6 libimobiledevice-utils usbmuxd && idevice_id -l',
                    'apt_libimobile'
                  )
                }
                className="text-blue-600 hover:text-blue-700 shrink-0 cursor-pointer flex items-center gap-1"
              >
                {copiedCmd === 'apt_libimobile' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCmd === 'apt_libimobile' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-slate-800">
              <span className="truncate">sudo systemctl stop usbmuxd</span>
              <button
                type="button"
                onClick={() => void copyCommand('sudo systemctl stop usbmuxd', 'stop_usbmuxd')}
                className="text-blue-600 hover:text-blue-700 shrink-0 cursor-pointer flex items-center gap-1"
              >
                {copiedCmd === 'stop_usbmuxd' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedCmd === 'stop_usbmuxd' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Track 2: Zero-Cable iPad .mobileconfig Profile Generator */}
        <section className="lg:col-span-6 rounded-3xl p-6 bg-white border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
                <Wifi className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Track 2 · Zero-Cable iPad `.mobileconfig` Generator
                </h2>
                <p className="text-xs text-slate-500">
                  No usbmux needed. Push Wi-Fi, PowerStage WebClip &amp; MDM directly to your iPad.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="text-[11px] font-medium text-slate-600 block mb-1">
                Staging Wi-Fi SSID (Optional)
              </label>
              <input
                type="text"
                value={wifiSsid}
                onChange={(e) => setWifiSsid(e.target.value)}
                placeholder="e.g. Depot-5G-Staging"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-600 block mb-1">
                Wi-Fi Password
              </label>
              <input
                type="password"
                value={wifiPassword}
                onChange={(e) => setWifiPassword(e.target.value)}
                placeholder="Leave blank if open network"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-600 block mb-1">
                Organization Name
              </label>
              <input
                type="text"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-600 block mb-1">
                MDM Server URL (Optional)
              </label>
              <input
                type="text"
                value={mdmServerUrl}
                onChange={(e) => setMdmServerUrl(e.target.value)}
                placeholder="https://mdm.company.com/enroll"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeWebClip}
                onChange={(e) => setIncludeWebClip(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 w-4 h-4"
              />
              <span>Include PowerStage Home Screen WebClip</span>
            </label>

            <button
              type="button"
              onClick={handleDownloadMobileConfig}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download `.mobileconfig`</span>
            </button>
          </div>
        </section>
      </div>

      {/* Live Apple Hardware Mirroring Hub */}
      <section className="rounded-3xl p-6 bg-white border border-slate-200 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2">
              <div
                className={`w-2.5 h-2.5 rounded-full ${
                  isConnected ? 'bg-blue-600' : 'bg-slate-400'
                }`}
              />
              <h2 className="text-base font-bold tracking-tight text-slate-900">
                Live iPad / iOS Hardware State
              </h2>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                {deviceRecord.transportMode === 'host_bridge'
                  ? 'Host usbmuxd'
                  : deviceRecord.transportMode === 'usb_descriptor_only'
                  ? 'USB Descriptor'
                  : 'Lockdown Telemetry'}
              </span>
            </div>
            <p className="text-xs mt-1 text-slate-500">
              Verified hardware identity from Host Bridge (`ideviceinfo`) or WebUSB (`0xFF/0xFE/0x02`)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshLockdown()}
              disabled={isConnecting || isRunningBridge}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer bg-white hover:bg-slate-50 border-slate-200 text-slate-800 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-slate-600 ${
                  isConnecting || isRunningBridge ? 'animate-spin' : ''
                }`}
              />
              <span>Refresh Values</span>
            </button>
            <button
              type="button"
              onClick={onOpenAppleIosModal}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Full iOS Workbench</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 space-y-1">
            <span className="text-[11px] font-medium block text-slate-500">
              Apple Hardware
            </span>
            <div className="text-sm font-bold truncate text-slate-900">
              {deviceRecord.productType || 'No Device'}
            </div>
            <div className="text-[10px] font-mono truncate text-slate-500">
              {deviceRecord.deviceName || 'Tap Read or Probe'}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 space-y-1">
            <span className="text-[11px] font-medium block text-slate-500">
              iPadOS / iOS
            </span>
            <div className="font-bold text-slate-900">
              {deviceRecord.productVersion || 'Pending'}
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              Build {deviceRecord.buildVersion || '—'}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 space-y-1">
            <span className="text-[11px] font-medium block text-slate-500">
              usbmuxd Link
            </span>
            <div className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  isConnected ? 'bg-blue-600' : 'bg-slate-400'
                }`}
              />
              <span
                className={`font-bold ${
                  isConnected ? 'text-blue-700' : 'text-slate-900'
                }`}
              >
                {deviceRecord.transportMode === 'host_bridge'
                  ? 'Host Bridge Live'
                  : isConnected
                  ? 'WebUSB Live'
                  : 'Not Connected'}
              </span>
            </div>
            <div className="text-[10px] font-mono truncate text-slate-500">
              {deviceRecord.serialNumber
                ? `SN: ${deviceRecord.serialNumber}`
                : deviceRecord.udid && deviceRecord.udid !== 'Pending'
                ? `UDID: ${deviceRecord.udid.slice(0, 12)}…`
                : 'VID 0x05AC'}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 space-y-1">
            <span className="text-[11px] font-medium block text-slate-500">
              Activation State
            </span>
            <div className="flex items-center gap-1.5">
              <Lock
                className={`w-3.5 h-3.5 ${
                  deviceRecord.activationState === 'Activated'
                    ? 'text-blue-600'
                    : 'text-slate-500'
                }`}
              />
              <span className="font-bold text-slate-900">
                {deviceRecord.activationState || 'Pending Probe'}
              </span>
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              Find My: {deviceRecord.fmiStatus || 'Unknown'}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 space-y-1">
            <span className="text-[11px] font-medium block text-slate-500">
              Host Trust Pairing
            </span>
            <div className="font-bold text-slate-900">
              {deviceRecord.isTrustedHostAttached ? 'Host Paired' : 'Unpaired'}
            </div>
            <div className="text-[10px] font-mono truncate text-slate-500">
              Wi-Fi Sync: {deviceRecord.wifiSyncEnabled ? 'ON' : 'OFF'}
            </div>
          </div>

          <div className="p-3.5 rounded-2xl border bg-slate-50 border-slate-200 space-y-1">
            <span className="text-[11px] font-medium block text-slate-500">
              MDM Supervision
            </span>
            <div className="text-sm font-bold text-slate-900">
              {deviceRecord.mdmSupervised ? 'Supervised' : 'Standard'}
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              Passcode: {deviceRecord.isPasswordProtected ? 'Set' : 'None / Unknown'}
            </div>
          </div>
        </div>
      </section>

      {/* Core iOS Action Cards */}
      <div
        className={`grid grid-cols-1 ${
          hostViewMode === 'desktop' ? 'md:grid-cols-3' : 'md:grid-cols-2'
        } gap-6`}
      >
        <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl border bg-slate-50 text-slate-700 border-slate-200">
              <Unlink className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900">
                iTunes &amp; Host Unpair
              </h3>
              <p className="text-xs text-slate-500">
                Revoke lockdown trust &amp; clear host pairings
              </p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Clear cached Lockdown pairing plists (<code className="text-slate-900 font-mono">idevicepair unpair</code>) and disable background iTunes Wi-Fi sync before resale or fleet handoff.
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onOpenItunesUnpairModal}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <span>Open Unpair Utility</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleDisableWifiSync()}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs transition cursor-pointer"
            >
              Disable Wi-Fi Sync
            </button>
          </div>
        </div>

        <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl border bg-slate-50 text-slate-700 border-slate-200">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900">
                Activation Lock &amp; MDM Release
              </h3>
              <p className="text-xs text-slate-500">
                Authorized ABM/DEP &amp; MDM escrow release
              </p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Execute authorized <code className="text-slate-900 font-mono">lockdownd Deactivate</code> requests and submit organization ABM/MDM activation lock clearance records.
          </p>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onOpenAppleIosModal}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <span>Open Activation Lock Tool</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="p-6 rounded-3xl border bg-white border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl border bg-slate-50 text-slate-700 border-slate-200">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900">
                MobileBackup2 &amp; Wire Trace
              </h3>
              <p className="text-xs text-slate-500">
                Inspect usbmuxd plist handshakes &amp; backups
              </p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Inspect raw XML plist packets exchanged with <code className="text-slate-900 font-mono">com.apple.mobile.lockdownd</code> and initiate <code className="text-slate-900 font-mono">com.apple.mobilebackup2</code> streams.
          </p>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onOpenAppleIosModal}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold text-xs transition flex items-center gap-1.5 cursor-pointer"
            >
              <span>Inspect Packets &amp; Backup</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Live Telemetry Log */}
      <TelemetryLog events={telemetryEvents} onClear={onClearTelemetry} />
    </div>
  );
};
