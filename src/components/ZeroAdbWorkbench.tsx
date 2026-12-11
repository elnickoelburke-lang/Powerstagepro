/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  QrCode,
  Usb,
  Cpu,
  Terminal,
  Cloud,
  Download,
  Upload,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  BatteryCharging,
  HardDrive,
  Folder,
  FileText,
  ExternalLink,
  Camera,
  Nfc,
  Smartphone,
  Unplug,
  Send,
  ChevronRight,
  Search,
} from 'lucide-react';
import { OEMProfile } from '../types';
import type { TabKey } from './TopNav';
import {
  probeAnyUsbDevice,
  probeMtpDeviceInfo,
  sendFileViaMtp,
  switchPhoneToAoaAccessoryMode,
  closeUsbDeviceSafe,
  formatMtpClaimBlockedMessage,
  isUsbInterfaceClaimBlockedError,
  getSafeNavigatorUsb,
  safeHex,
  type UniversalUsbProbeReport,
} from '../utils/universalUsbConnector';
import { formatSerialOpenError, serialPortBridge, WebSerialPortBridge, type SerialBaudRate } from '../utils/webSerialManager';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import {
  loadActiveManifestSnapshot,
  lookupManifestDevice,
} from '../utils/autoStagePipeline';
import type { ManifestDeviceRow } from '../utils/manifestSpreadsheet';
import { AnimatedSuccessCheckmark } from './AnimatedSuccessCheckmark';

interface ZeroAdbWorkbenchProps {
  selectedProfile: OEMProfile;
  onOpenSixTapQr: () => void;
  onNavigateTab: (tab: TabKey) => void;
  onOpenScanner?: () => void;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

function formatGigabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 GB';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export const ZeroAdbWorkbench: React.FC<ZeroAdbWorkbenchProps> = ({
  selectedProfile,
  onOpenSixTapQr,
  onNavigateTab,
  onOpenScanner,
  onLogTelemetry,
}) => {
  const inIframe = typeof window !== 'undefined' && window.self !== window.top;
  const webUsbAvailable = Boolean(getSafeNavigatorUsb());
  const webSerialAvailable = WebSerialPortBridge.isSupported();

  // Zero-cable provisioning profile fields (used in real android_provisioning.json & NFC properties)
  const [wifiSsid, setWifiSsid] = useState<string>('Office_Provisioning_5G');
  const [wifiPassword, setWifiPassword] = useState<string>('');
  const [provisioningNote, setProvisioningNote] = useState<string | null>(null);

  // Unfiltered WebUSB + MTP + AOA state
  const rawProbedDeviceRef = useRef<any>(null);
  const [pairedUsbCount, setPairedUsbCount] = useState<number>(0);
  const [isScanningUsb, setIsScanningUsb] = useState<boolean>(false);
  const [isProbingMtp, setIsProbingMtp] = useState<boolean>(false);
  const [isPushingMtp, setIsPushingMtp] = useState<boolean>(false);
  const [isSwitchingAoa, setIsSwitchingAoa] = useState<boolean>(false);
  const [usbReport, setUsbReport] = useState<UniversalUsbProbeReport | null>(null);
  const [usbError, setUsbError] = useState<string | null>(null);
  const [mtpPushStatus, setMtpPushStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [aoaNote, setAoaNote] = useState<string | null>(null);
  const mtpFileInputRef = useRef<HTMLInputElement | null>(null);

  // WebSerial CDC-ACM Modem AT Engine state
  const [serialConnected, setSerialConnected] = useState<boolean>(() => serialPortBridge.isConnected());
  const [serialBusy, setSerialBusy] = useState<boolean>(false);
  const [serialError, setSerialError] = useState<string | null>(null);
  const [atCommand, setAtCommand] = useState<string>('ATI');
  const [serialLogs, setSerialLogs] = useState<string[]>([]);

  // Manifest / Barcode offline check-in
  const [manifestCount, setManifestCount] = useState<number>(
    () => loadActiveManifestSnapshot()?.rows.length ?? 0
  );
  const [checkInInput, setCheckInInput] = useState<string>('');
  const [manifestMatch, setManifestMatch] = useState<{
    manifestName: string;
    device: ManifestDeviceRow;
  } | null>(null);
  const [manifestMissQuery, setManifestMissQuery] = useState<string | null>(null);

  // Refresh paired USB device count & manifest count
  useEffect(() => {
    let active = true;
    const usb = getSafeNavigatorUsb();
    const syncPaired = async () => {
      if (!usb?.getDevices) return;
      try {
        const list = await usb.getDevices();
        if (active) setPairedUsbCount(Array.isArray(list) ? list.length : 0);
      } catch {
        // ignore in restricted contexts
      }
    };
    void syncPaired();
    setManifestCount(loadActiveManifestSnapshot()?.rows.length ?? 0);

    try {
      if (usb?.addEventListener) {
        usb.addEventListener('connect', syncPaired);
        usb.addEventListener('disconnect', syncPaired);
      }
    } catch {
      // ignore
    }

    return () => {
      active = false;
      try {
        if (usb?.removeEventListener) {
          usb.removeEventListener('connect', syncPaired);
          usb.removeEventListener('disconnect', syncPaired);
        }
      } catch {
        // ignore
      }
      if (rawProbedDeviceRef.current) {
        const stale = rawProbedDeviceRef.current;
        rawProbedDeviceRef.current = null;
        void closeUsbDeviceSafe(stale);
      }
    };
  }, []);

  // Subscribe cleanly to real WebSerial RX stream and connection status
  useEffect(() => {
    const unsubData = serialPortBridge.onData((_bytes, text) => {
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return;
      setSerialLogs((prev) => [...prev.slice(-40), ...lines.map((l) => `RX: ${l}`)]);
    });
    const unsubStatus = serialPortBridge.onStatus((status, details) => {
      if (status === 'connected') {
        setSerialConnected(true);
      } else if (status === 'disconnected') {
        setSerialConnected(false);
        if (details) {
          setSerialLogs((prev) => [...prev.slice(-40), `SYS: ${details}`]);
        }
      } else if (status === 'error' && details) {
        setSerialError(details);
      }
    });
    return () => {
      unsubData();
      unsubStatus();
    };
  }, []);

  const buildProvisioningPayload = () => ({
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
      'com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver',
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM':
      'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=',
    'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION':
      'https://testdpc-latest-apk.appspot.com',
    'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
    'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
    'android.app.extra.PROVISIONING_SKIP_USER_SETUP': true,
    ...(wifiSsid.trim()
      ? {
          'android.app.extra.PROVISIONING_WIFI_SSID': wifiSsid.trim(),
          ...(wifiPassword ? { 'android.app.extra.PROVISIONING_WIFI_PASSWORD': wifiPassword } : {}),
        }
      : {}),
    'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
      auto_exit_setup_wizard: true,
      target_oem_package: selectedProfile.setupPackage,
      skip_google_account: true,
      skip_biometrics: true,
    },
  });

  const handleDownloadOtgJson = () => {
    const jsonText = JSON.stringify(buildProvisioningPayload(), null, 2);
    downloadBlob(jsonText, 'android_provisioning.json', 'application/json;charset=utf-8');
    setProvisioningNote(
      'Downloaded android_provisioning.json — copy to the root of a FAT32 USB drive and plug via OTG on the Welcome screen.'
    );
    onLogTelemetry?.('action', `Exported USB-OTG provisioning JSON for ${selectedProfile.name}`);
  };

  const handleDownloadNfcProperties = () => {
    const props = [
      '# AOSP NFC Provisioning NDEF Payload (application/com.android.managedprovisioning)',
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_NAME=com.afwsamples.testdpc',
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME=com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver',
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM=gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=',
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION=https://testdpc-latest-apk.appspot.com',
      'android.app.extra.PROVISIONING_SKIP_ENCRYPTION=true',
      'android.app.extra.PROVISIONING_SKIP_USER_SETUP=true',
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED=true',
      ...(wifiSsid.trim()
        ? [
            `android.app.extra.PROVISIONING_WIFI_SSID=${wifiSsid.trim()}`,
            ...(wifiPassword
              ? [
                  `android.app.extra.PROVISIONING_WIFI_PASSWORD=${wifiPassword}`,
                  'android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE=WPA',
                ]
              : []),
          ]
        : []),
      `android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE=auto_exit_setup_wizard=true,target_oem_package=${selectedProfile.setupPackage}`,
    ].join('\n');

    downloadBlob(props, 'nfc_provisioning.properties', 'text/plain;charset=utf-8');
    setProvisioningNote(
      'Downloaded nfc_provisioning.properties — write as an NDEF MIME record (application/com.android.managedprovisioning).'
    );
    onLogTelemetry?.('action', `Exported NFC NDEF properties for ${selectedProfile.name}`);
  };

  const handleScanAnyUsb = async (useAlreadyPairedOnly = false) => {
    if (isScanningUsb) return;
    setIsScanningUsb(true);
    setUsbError(null);
    setMtpPushStatus(null);
    setAoaNote(null);
    try {
      const { report, rawDevice } = await probeAnyUsbDevice({
        useAlreadyPairedOnly,
        previousDevice: rawProbedDeviceRef.current,
        verifyInterfaceClaims: false,
      });
      rawProbedDeviceRef.current = rawDevice;
      setUsbReport(report);
      const usb = getSafeNavigatorUsb();
      if (usb?.getDevices) {
        const list = await usb.getDevices().catch(() => []);
        setPairedUsbCount(Array.isArray(list) ? list.length : 0);
      }
      onLogTelemetry?.(
        report.openOk ? 'success' : 'warn',
        `Zero-ADB USB Scan: ${report.productName} (${report.vidHex}:${report.pidHex}) — ${report.interfaces.length} interface(s)`
      );
    } catch (err: any) {
      if (err?.name !== 'NotFoundError') {
        setUsbError(err?.message || 'USB descriptor scan failed.');
      }
    } finally {
      setIsScanningUsb(false);
    }
  };

  const mtpInterface = usbReport?.interfaces.find(
    (i) => i.isMtpOrPtp && i.hasBulkInOut && i.bulkInEndpoint !== undefined && i.bulkOutEndpoint !== undefined
  );

  const handleProbeMtp = async () => {
    if (
      !rawProbedDeviceRef.current ||
      !mtpInterface ||
      mtpInterface.bulkInEndpoint === undefined ||
      mtpInterface.bulkOutEndpoint === undefined
    ) {
      setUsbError('No MTP bulk endpoints detected on the scanned USB device.');
      return;
    }
    setIsProbingMtp(true);
    setUsbError(null);
    try {
      const res = await probeMtpDeviceInfo(
        rawProbedDeviceRef.current,
        mtpInterface.interfaceNumber,
        mtpInterface.bulkInEndpoint,
        mtpInterface.bulkOutEndpoint
      );
      setUsbReport((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          mtpProbe: res,
          interfaces:
            !res.ok && res.claimBlockedByOs
              ? prev.interfaces.map((iface) =>
                  iface.interfaceNumber === mtpInterface.interfaceNumber
                    ? { ...iface, claimStatus: 'os_locked', claimError: 'Host OS MTP driver locked' }
                    : iface
                )
              : prev.interfaces,
        };
      });
      if (res.ok) {
        onLogTelemetry?.(
          'success',
          `MTP Telemetry: ${res.friendlyName || res.model || 'Device'}${
            res.batteryPercent !== undefined ? ` · ${res.batteryPercent}% Battery` : ''
          }`
        );
      } else {
        setUsbError(
          res.error ||
            formatMtpClaimBlockedMessage(mtpInterface.interfaceNumber, usbReport?.productName)
        );
      }
    } catch (err: any) {
      setUsbError(
        isUsbInterfaceClaimBlockedError(err)
          ? formatMtpClaimBlockedMessage(mtpInterface.interfaceNumber, usbReport?.productName)
          : err?.message || 'MTP DeviceInfo query failed.'
      );
    } finally {
      setIsProbingMtp(false);
    }
  };

  const pushBytesViaMtp = async (fileName: string, fileBytes: Uint8Array) => {
    if (
      !rawProbedDeviceRef.current ||
      !mtpInterface ||
      mtpInterface.bulkInEndpoint === undefined ||
      mtpInterface.bulkOutEndpoint === undefined
    ) {
      setUsbError('Scan a phone in File Transfer (MTP) mode before pushing files.');
      return;
    }
    const storageId = usbReport?.mtpProbe?.storages?.[0]?.storageId ?? 0x00010001;
    setIsPushingMtp(true);
    setUsbError(null);
    setMtpPushStatus(null);
    try {
      const res = await sendFileViaMtp(
        rawProbedDeviceRef.current,
        mtpInterface.interfaceNumber,
        mtpInterface.bulkInEndpoint,
        mtpInterface.bulkOutEndpoint,
        fileName,
        fileBytes,
        storageId
      );
      if (res.ok) {
        const handleNote =
          res.objectHandle !== undefined ? ` (Handle 0x${safeHex(res.objectHandle, 8)})` : '';
        setMtpPushStatus({
          ok: true,
          text: `Pushed "${res.fileName}" (${res.bytesSent.toLocaleString()} bytes) over MTP without ADB${handleNote}.`,
        });
        onLogTelemetry?.('success', `MTP Push OK: ${res.fileName} (${res.bytesSent} bytes)`);
        const refreshed = await probeMtpDeviceInfo(
          rawProbedDeviceRef.current,
          mtpInterface.interfaceNumber,
          mtpInterface.bulkInEndpoint,
          mtpInterface.bulkOutEndpoint
        ).catch(() => null);
        if (refreshed?.ok) {
          setUsbReport((prev) => (prev ? { ...prev, mtpProbe: refreshed } : prev));
        }
      } else {
        setMtpPushStatus({
          ok: false,
          text: res.error || 'MTP transfer rejected by target handset or host OS.',
        });
      }
    } catch (err: any) {
      setMtpPushStatus({
        ok: false,
        text: err?.message || 'MTP SendObject failed.',
      });
    } finally {
      setIsPushingMtp(false);
    }
  };

  const handleSwitchAoa = async () => {
    if (!rawProbedDeviceRef.current || isSwitchingAoa) return;
    setIsSwitchingAoa(true);
    setUsbError(null);
    setAoaNote(null);
    try {
      const res = await switchPhoneToAoaAccessoryMode(rawProbedDeviceRef.current);
      if (res.switchedToAccessory) {
        setAoaNote(
          'AOA Req 53 START sent! Device is re-enumerating in Accessory Mode (VID 0x18D1). Re-scan USB in ~2 seconds.'
        );
        onLogTelemetry?.('success', 'Switched phone to AOA Accessory Mode without ADB.');
      } else {
        setUsbError(res.error || 'Device rejected AOA EP0 handshake.');
      }
    } catch (err: any) {
      setUsbError(err?.message || 'AOA switch failed.');
    } finally {
      setIsSwitchingAoa(false);
    }
  };

  const handleConnectSerial = async (baudRate: SerialBaudRate = 115200) => {
    if (serialBusy) return;
    setSerialBusy(true);
    setSerialError(null);
    try {
      const res = await serialPortBridge.requestAndOpenPort(baudRate, true);
      if (res.success && res.info) {
        setSerialConnected(true);
        const vid = res.info.usbVendorId ? `0x${safeHex(res.info.usbVendorId, 4)}` : 'CDC';
        const pid = res.info.usbProductId ? `0x${safeHex(res.info.usbProductId, 4)}` : 'COM';
        setSerialLogs((prev) => [
          ...prev.slice(-30),
          `SYS: Opened Serial/Modem COM (${vid}:${pid}) @ ${res.info?.baudRate || baudRate} bps`,
        ]);
        onLogTelemetry?.('success', `WebSerial COM opened (${vid}:${pid}) without ADB.`);
        const probe = await serialPortBridge.probeAtModemInfo();
        if (probe.error) {
          setSerialError(probe.error);
        } else if (probe.rawLines.length === 0) {
          setSerialLogs((prev) => [
            ...prev.slice(-30),
            'SYS: Port open. No AT echo yet — try sending ATI or select the handset Modem COM port.',
          ]);
        }
      } else if (res.error) {
        setSerialError(res.error);
      }
    } catch (err: any) {
      setSerialError(formatSerialOpenError(err));
    } finally {
      setSerialBusy(false);
    }
  };

  const handleDisconnectSerial = async () => {
    setSerialBusy(true);
    try {
      await serialPortBridge.disconnect();
      setSerialConnected(false);
    } finally {
      setSerialBusy(false);
    }
  };

  const handleRunAtPreset = async (mode: 'info' | 'battery_signal' | 'sim_carrier') => {
    if (!serialConnected || serialBusy) return;
    setSerialError(null);
    if (mode === 'info') {
      setSerialBusy(true);
      try {
        setSerialLogs((prev) => [...prev.slice(-30), 'TX: ATI / AT+CGMI / AT+CGMM / AT+CGSN']);
        const res = await serialPortBridge.probeAtModemInfo();
        if (res.error) setSerialError(res.error);
        else if (res.rawLines.length === 0) {
          setSerialLogs((prev) => [...prev.slice(-30), 'SYS: No AT echo received on this port.']);
        }
      } finally {
        setSerialBusy(false);
      }
      return;
    }

    const cmds = mode === 'battery_signal' ? ['AT+CBC', 'AT+CSQ'] : ['AT+CPIN?', 'AT+COPS?'];
    for (const cmd of cmds) {
      const ok = await serialPortBridge.write(`${cmd}\r\n`);
      if (!ok) {
        setSerialError('Serial port write failed.');
        break;
      }
      setSerialLogs((prev) => [...prev.slice(-30), `TX: ${cmd}`]);
      await new Promise((r) => setTimeout(r, 150));
    }
  };

  const handleSendCustomAt = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = atCommand.trim();
    if (!clean || !serialConnected) return;
    setSerialError(null);
    const ok = await serialPortBridge.write(`${clean}\r\n`);
    if (ok) {
      setSerialLogs((prev) => [...prev.slice(-30), `TX: ${clean}`]);
    } else {
      setSerialError('Serial port write failed.');
    }
  };

  const handleLookupCheckIn = (raw: string) => {
    const clean = raw.trim();
    setManifestMissQuery(null);
    if (!clean) {
      setManifestMatch(null);
      return;
    }
    const hit = lookupManifestDevice(clean);
    if (hit) {
      setManifestMatch(hit);
      onLogTelemetry?.(
        'success',
        `Zero-ADB Manifest Check-In: ${hit.device.serialNumber} (${hit.device.deviceModel})`
      );
    } else {
      setManifestMatch(null);
      setManifestMissQuery(clean);
    }
  };

  // Context-aware hardware routing suggestions from real USB VID / interface descriptors
  const detectedFastboot = Boolean(usbReport?.interfaces.some((i) => i.isFastboot));
  const detectedOdin = usbReport?.vendorId === 0x04e8;
  const detectedEdl = usbReport?.vendorId === 0x05c6;
  const detectedMtk = usbReport?.vendorId === 0x0e8d;
  const detectedIos =
    usbReport?.vendorId === 0x05ac || Boolean(usbReport?.interfaces.some((i) => i.isAppleUsbmux));
  const detectedCdcModem = Boolean(usbReport?.interfaces.some((i) => i.isCdcModemOrSerial));

  return (
    <div className="space-y-6">
      {/* Header Banner: Zero-ADB Reality Summary */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4 transition-colors">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                Zero-ADB Hardware &amp; Enrollment Bench
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">{selectedProfile.setupPackage}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Stage, Read &amp; Enroll Devices Without USB Debugging
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
              Factory-sealed phones, Setup-Wizard units, MTP-only handsets, modems, and bricked pre-OS devices cannot answer ADB. Use the active non-ADB transport paths below.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenSixTapQr}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
            >
              <QrCode className="w-4 h-4" />
              <span>Launch 6-Tap QR</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('zerotouch')}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Live Google ZTE API</span>
            </button>
          </div>
        </div>

        {/* Direct Pre-OS & Alternate Protocol Quick-Jump Strip */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 font-medium mr-1">Pre-OS / Non-ADB Flashers:</span>
          {[
            { tab: 'fastboot' as TabKey, label: 'Fastboot Bootloader', active: detectedFastboot },
            { tab: 'odin' as TabKey, label: 'Samsung Odin / LOKE', active: detectedOdin },
            { tab: 'edl' as TabKey, label: 'Qualcomm EDL 9008', active: detectedEdl },
            { tab: 'mtk' as TabKey, label: 'MediaTek BROM', active: detectedMtk },
            { tab: 'apple-ios' as TabKey, label: 'Apple iOS usbmuxd', active: detectedIos },
          ].map((item) => (
            <button
              key={item.tab}
              type="button"
              onClick={() => onNavigateTab(item.tab)}
              className={`px-3 py-1.5 rounded-lg border font-semibold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                item.active
                  ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800 text-blue-800 dark:text-blue-300'
                  : 'bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <span>{item.label}</span>
              <ChevronRight className="w-3.5 h-3.5 opacity-70" />
            </button>
          ))}
        </div>
      </section>

      {/* Main 2-Column Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (7 cols): USB MTP / AOA Bridge + WebSerial AT Modem */}
        <div className="xl:col-span-7 space-y-6">
          {/* PANEL 2: Any-Phone WebUSB + MTP + AOA Bridge */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4 transition-colors">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Usb className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Any-Phone USB Bridge (MTP / AOA / Descriptor Probe)</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Reads phone descriptors, MTP battery/storage telemetry &amp; pushes files over USB without ADB or RSA keys
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {pairedUsbCount > 0 && webUsbAvailable && (
                  <button
                    type="button"
                    disabled={isScanningUsb}
                    onClick={() => void handleScanAnyUsb(true)}
                    className="px-3 py-2 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50 text-blue-800 dark:text-blue-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isScanningUsb ? 'animate-spin' : ''}`} />
                    <span>Re-Scan Paired ({pairedUsbCount})</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isScanningUsb || !webUsbAvailable}
                  onClick={() => void handleScanAnyUsb(false)}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>{isScanningUsb ? 'Scanning USB...' : 'Scan Any Plugged-In Phone'}</span>
                </button>
              </div>
            </div>

            {!webUsbAvailable && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span>
                  WebUSB (`navigator.usb`) is unavailable or restricted in this frame. Open in Desktop or Android Chrome (full tab) to scan USB ports.
                </span>
                {typeof window !== 'undefined' && inIframe && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Full Tab</span>
                  </a>
                )}
              </div>
            )}

            {usbError && (
              <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 space-y-2.5 min-w-0">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span className="min-w-0 flex-1 break-words leading-relaxed">{usbError}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  {usbReport?.openOk && (
                    <button
                      type="button"
                      disabled={isSwitchingAoa}
                      onClick={() => void handleSwitchAoa()}
                      className="px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {isSwitchingAoa ? 'Handshaking AOA...' : 'Switch to AOA Accessory Mode'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateTab('command-console')}
                    className="px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-900 dark:text-rose-200 hover:bg-rose-100/60 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Route via Host Bridge (:8765)
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSixTapQr}
                    className="px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-900 dark:text-rose-200 hover:bg-rose-100/60 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Use Zero-Cable 6-Tap QR
                  </button>
                </div>
              </div>
            )}

            {!usbReport ? (
              <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-400 space-y-2">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  No USB device scanned yet — works even when USB Debugging is OFF
                </div>
                <p className="leading-relaxed">
                  Plug in any handset in <strong className="text-slate-900 dark:text-slate-100">File Transfer (MTP)</strong>,{' '}
                  <strong className="text-slate-900 dark:text-slate-100">Charging Only</strong>,{' '}
                  <strong className="text-slate-900 dark:text-slate-100">Download/Odin</strong>,{' '}
                  <strong className="text-slate-900 dark:text-slate-100">Fastboot</strong>, or{' '}
                  <strong className="text-slate-900 dark:text-slate-100">iOS USB</strong> mode, then tap{' '}
                  <strong className="text-slate-900 dark:text-slate-100">Scan Any Plugged-In Phone</strong>.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Hardware Identification Summary */}
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {usbReport.productName}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {usbReport.manufacturerName} · VID {usbReport.vidHex} · PID {usbReport.pidHex} · USB {usbReport.usbVersion}
                        {usbReport.serialNumber && usbReport.serialNumber !== 'Unavailable'
                          ? ` · SN ${usbReport.serialNumber}`
                          : ''}
                      </div>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 font-semibold">
                      {usbReport.interfaces.length} interface(s)
                    </span>
                  </div>

                  <div className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/30 text-xs text-blue-950 dark:text-blue-200 leading-relaxed">
                    {usbReport.diagnosisSummary}
                  </div>

                  {/* Detected Interfaces List */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                    {usbReport.interfaces.map((iface) => (
                      <div
                        key={iface.interfaceNumber}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 flex items-center justify-between gap-2"
                      >
                        <span className="truncate">
                          #{iface.interfaceNumber} {iface.classification}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">{iface.claimStatus}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Live Non-ADB Protocol Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  {mtpInterface && (
                    <>
                      <button
                        type="button"
                        disabled={isProbingMtp}
                        onClick={() => void handleProbeMtp()}
                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <HardDrive className={`w-3.5 h-3.5 ${isProbingMtp ? 'animate-spin' : ''}`} />
                        <span>{isProbingMtp ? 'Reading MTP...' : 'Read MTP Telemetry & Storage'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isPushingMtp}
                        onClick={() => {
                          const bytes = new TextEncoder().encode(
                            JSON.stringify(buildProvisioningPayload(), null, 2)
                          );
                          void pushBytesViaMtp('android_provisioning.json', bytes);
                        }}
                        className="px-3 py-2 rounded-xl border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50 text-blue-800 dark:text-blue-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Push Provisioning JSON via MTP</span>
                      </button>

                      <button
                        type="button"
                        disabled={isPushingMtp}
                        onClick={() => mtpFileInputRef.current?.click()}
                        className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Upload className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                        <span>{isPushingMtp ? 'Pushing...' : 'Push Custom File (.apk / .mobileconfig)'}</span>
                      </button>
                      <input
                        ref={mtpFileInputRef}
                        type="file"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          const buf = await file.arrayBuffer();
                          void pushBytesViaMtp(file.name, new Uint8Array(buf));
                        }}
                      />
                    </>
                  )}

                  {usbReport.openOk && (
                    <button
                      type="button"
                      disabled={isSwitchingAoa}
                      onClick={() => void handleSwitchAoa()}
                      className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Cpu className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                      <span>
                        {isSwitchingAoa ? 'Handshaking AOA...' : 'Switch to AOA Accessory Mode'}
                      </span>
                    </button>
                  )}

                  {detectedCdcModem && webSerialAvailable && !serialConnected && (
                    <button
                      type="button"
                      onClick={() => void handleConnectSerial()}
                      className="px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      <span>Open Detected Modem AT Port</span>
                    </button>
                  )}
                </div>

                {aoaNote && (
                  <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/30 text-xs text-blue-900 dark:text-blue-200">
                    {aoaNote}
                  </div>
                )}

                {mtpPushStatus && (
                  <div
                    key={`mtp-${mtpPushStatus.text}`}
                    className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                      mtpPushStatus.ok
                        ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                        : 'border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    {mtpPushStatus.ok ? (
                      <AnimatedSuccessCheckmark sizeClass="w-4 h-4" className="mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <span>{mtpPushStatus.text}</span>
                  </div>
                )}

                {/* MTP DeviceInfo Telemetry Output */}
                {usbReport.mtpProbe?.ok && (
                  <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-white dark:bg-slate-900 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-blue-800 dark:text-blue-300">
                        Live MTP 1.1 DeviceInfo &amp; Storage (Zero ADB)
                      </span>
                      {usbReport.mtpProbe.batteryPercent !== undefined && (
                        <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                          <BatteryCharging className="w-3.5 h-3.5" />
                          <span>{usbReport.mtpProbe.batteryPercent}% Battery</span>
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono text-slate-800 dark:text-slate-200">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Model:</span>{' '}
                        {usbReport.mtpProbe.friendlyName ||
                          `${usbReport.mtpProbe.manufacturer || ''} ${usbReport.mtpProbe.model || ''}`.trim() ||
                          'Android MTP'}
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400">Serial:</span>{' '}
                        {usbReport.mtpProbe.serialNumber || 'Unavailable'}
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-500 dark:text-slate-400">Firmware:</span>{' '}
                        {usbReport.mtpProbe.deviceVersion || 'N/A'} ·{' '}
                        <span className="text-slate-500 dark:text-slate-400">Ops Supported:</span>{' '}
                        {usbReport.mtpProbe.supportedOpsCount ?? 0}
                      </div>
                    </div>

                    {usbReport.mtpProbe.storages && usbReport.mtpProbe.storages.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Mounted Storage Volumes
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {usbReport.mtpProbe.storages.map((st) => (
                            <div
                              key={st.storageId}
                              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-mono tabular-nums"
                            >
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {st.description || st.volumeLabel}
                              </div>
                              <div className="text-slate-600 dark:text-slate-400 text-[11px]">
                                {formatGigabytes(st.freeSpaceBytes)} free /{' '}
                                {formatGigabytes(st.maxCapacityBytes)} total
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {usbReport.mtpProbe.rootObjects && usbReport.mtpProbe.rootObjects.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          Root Objects ({usbReport.mtpProbe.rootObjects.length})
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px] font-mono">
                          {usbReport.mtpProbe.rootObjects.slice(0, 12).map((obj) => (
                            <div
                              key={obj.handle}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 flex items-center gap-1.5 truncate"
                            >
                              {obj.isFolder ? (
                                <Folder className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                              ) : (
                                <FileText className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0" />
                              )}
                              <span className="truncate">{obj.filename}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* PANEL 3: WebSerial CDC-ACM Modem AT Diagnostics */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4 transition-colors">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>CDC-ACM Modem &amp; AT Serial Engine</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Reads IMEI, carrier lock, battery &amp; baseband directly from Samsung/Qualcomm/MTK modem COM ports (Zero ADB)
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!serialConnected ? (
                  <button
                    type="button"
                    disabled={!webSerialAvailable || serialBusy}
                    onClick={() => void handleConnectSerial()}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>{serialBusy ? 'Opening COM...' : 'Open Modem COM Port'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={serialBusy}
                    onClick={() => void handleDisconnectSerial()}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Unplug className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                    <span>Close COM Port</span>
                  </button>
                )}
              </div>
            </div>

            {!webSerialAvailable && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-400">
                WebSerial (`navigator.serial`) requires Desktop Google Chrome or Microsoft Edge v89+. Mobile Android Chrome does not expose serial COM handles to browser tabs.
              </div>
            )}

            {serialError && (
              <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200 space-y-2.5 min-w-0">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span className="min-w-0 flex-1 break-words leading-relaxed">{serialError}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    disabled={!webSerialAvailable || serialBusy}
                    onClick={() => void handleConnectSerial(9600)}
                    className="px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    Retry @ 9600 Baud
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('command-console')}
                    className="px-2.5 py-1 rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-900 dark:text-rose-200 hover:bg-rose-100/60 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Route via Host Bridge (:8765)
                  </button>
                </div>
              </div>
            )}

            {serialConnected && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={serialBusy}
                    onClick={() => void handleRunAtPreset('info')}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Query Model &amp; IMEI (ATI / AT+CGSN)
                  </button>
                  <button
                    type="button"
                    disabled={serialBusy}
                    onClick={() => void handleRunAtPreset('battery_signal')}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Battery &amp; RSSI (AT+CBC / CSQ)
                  </button>
                  <button
                    type="button"
                    disabled={serialBusy}
                    onClick={() => void handleRunAtPreset('sim_carrier')}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    SIM &amp; Carrier (AT+CPIN? / COPS?)
                  </button>
                </div>

                <form onSubmit={handleSendCustomAt} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={atCommand}
                    onChange={(e) => setAtCommand(e.target.value)}
                    placeholder="Enter AT command (e.g. ATI, AT+GSN)..."
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Send AT
                  </button>
                </form>
              </div>
            )}

            {serialLogs.length > 0 && (
              <pre className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-mono text-slate-800 dark:text-slate-200 max-h-44 overflow-y-auto whitespace-pre-wrap">
                {serialLogs.join('\n')}
              </pre>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN (5 cols): Zero-Cable Provisioning + Barcode Check-In */}
        <div className="xl:col-span-5 space-y-6">
          {/* PANEL 1: Zero-Cable Provisioning (6-Tap QR, OTG JSON, NFC, Cloud ZTE) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4 transition-colors">
            <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <QrCode className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Zero-Cable Provisioning (Welcome Screen)</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Provision fresh or reset Android units directly from Android&apos;s native Setup Wizard without touching Developer Options
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Provisioning Wi-Fi SSID
                </label>
                <input
                  type="text"
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                  placeholder="Optional Wi-Fi SSID"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-900 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Wi-Fi Password
                </label>
                <input
                  type="password"
                  value={wifiPassword}
                  onChange={(e) => setWifiPassword(e.target.value)}
                  placeholder="Optional WPA2 key"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-900 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={onOpenSixTapQr}
                className="w-full px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-between cursor-pointer shadow-xs"
              >
                <span className="flex items-center gap-2">
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span>Open 6-Tap Setup QR &amp; Printable Sheet</span>
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>

              <button
                type="button"
                onClick={handleDownloadOtgJson}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Download className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">Download USB-OTG android_provisioning.json</span>
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 ml-2">FAT32 Root</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadNfcProperties}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Nfc className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">Download NFC NDEF Payload (.properties)</span>
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 ml-2">NDEF Bump</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigateTab('zerotouch')}
                className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="truncate">Google Zero-Touch Customer API &amp; Knox KME</span>
                </span>
                <ChevronRight className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              </button>
            </div>

            {provisioningNote && (
              <div
                key={`prov-note-${provisioningNote}`}
                className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2"
              >
                <AnimatedSuccessCheckmark sizeClass="w-4 h-4" className="mt-0.5" />
                <span>{provisioningNote}</span>
              </div>
            )}
          </section>

          {/* PANEL 4: Offline Barcode / IMEI Manifest Check-In (No Cable / Broken Port) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-4 transition-colors">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Optical / Manifest Check-In (Zero USB)</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                  Active Manifest: {manifestCount > 0 ? `${manifestCount.toLocaleString()} devices synced` : 'No CSV manifest loaded'}
                </p>
              </div>
              {onOpenScanner && (
                <button
                  type="button"
                  onClick={onOpenScanner}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Camera className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Camera Scan</span>
                </button>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleLookupCheckIn(checkInInput);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={checkInInput}
                onChange={(e) => setCheckInInput(e.target.value)}
                placeholder="Scan box IMEI or Serial Number..."
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:bg-white dark:focus:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Lookup</span>
              </button>
            </form>

            {manifestMatch && (
              <div
                key={`match-${manifestMatch.device.serialNumber}`}
                className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 space-y-1.5 text-xs"
              >
                <div className="font-bold text-emerald-950 dark:text-emerald-200 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <AnimatedSuccessCheckmark sizeClass="w-4 h-4" />
                    <span>Manifest Match · Row #{manifestMatch.device.rowNumber}</span>
                  </span>
                  <span className="font-mono">{manifestMatch.manifestName}</span>
                </div>
                <div className="font-mono text-emerald-900 dark:text-emerald-300 space-y-0.5">
                  <div>Serial: {manifestMatch.device.serialNumber}</div>
                  {manifestMatch.device.imei && <div>IMEI: {manifestMatch.device.imei}</div>}
                  <div>Model: {manifestMatch.device.deviceModel}</div>
                </div>
              </div>
            )}

            {manifestMissQuery && (
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-300 space-y-2">
                <div>
                  No row matched <span className="font-mono font-semibold">{manifestMissQuery}</span> in the current warehouse CSV manifest. You can still claim/verify it via Live Google Zero-Touch or Warehouse HUD.
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('warehouse-hud')}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Open Warehouse Manifest HUD
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
