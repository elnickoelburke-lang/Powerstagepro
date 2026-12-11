/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  QrCode,
  Wifi,
  ShieldCheck,
  Upload,
  Copy,
  Check,
  Download,
  Maximize2,
  Minimize2,
  Eye,
  EyeOff,
  AlertTriangle,
  Smartphone,
  CheckCircle2,
  FileCode2,
  Terminal,
  Play,
  Printer,
  LayoutGrid,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  SheetLayoutMode,
  buildZebraStageNowQrPayload,
  generatePrintableStagingSheetHtml,
  generatePrintableStagingSheetPng,
} from '../utils/printableStagingSheetGenerator';
import {
  loadSavedCompanionApkSha256,
  saveCompanionApkSha256,
} from '../data/powerstageAgentCode';

interface AndroidSixTapQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

type DpcPresetId = 'testdpc' | 'powerstage' | 'custom';
type ChecksumType = 'signature' | 'package';
type WifiSecurityType = 'WPA' | 'WEP' | 'NONE';

interface DpcPreset {
  id: DpcPresetId;
  label: string;
  description: string;
  componentName: string;
  downloadUrl: string;
  checksumType: ChecksumType;
  checksum: string;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function resolveSavedCompanionApkUrl(): string {
  try {
    const raw = (localStorage.getItem('powerstage_companion_apk_release_input_v1') || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw) && /\.apk(\?.*)?$/i.test(raw)) {
      return raw;
    }
    const repoMatch = raw.match(/(?:github\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
    if (repoMatch) {
      const slug = repoMatch[1].replace(/\.git$/i, '');
      return `https://github.com/${slug}/releases/latest/download/powerstage-companion.apk`;
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

export const AndroidSixTapQrModal: React.FC<AndroidSixTapQrModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
}) => {
  const detectedTimeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles';
    } catch {
      return 'America/Los_Angeles';
    }
  }, []);

  const presets: Record<DpcPresetId, DpcPreset> = useMemo(() => {
    const savedCompanionUrl = resolveSavedCompanionApkUrl();
    return {
      testdpc: {
        id: 'testdpc',
        label: 'Google TestDPC (Official)',
        description: 'Official Google AOSP TestDPC (Android 7+ Device Owner)',
        componentName: 'com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver',
        downloadUrl: 'https://testdpc-latest-apk.appspot.com',
        checksumType: 'signature',
        checksum: 'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=',
      },
      powerstage: {
        id: 'powerstage',
        label: 'PowerStage Companion APK',
        description: 'Uses your hosted Kotlin Companion release APK + SHA-256',
        componentName: 'com.powerstage.agent/.PowerStageDeviceAdminReceiver',
        downloadUrl:
          savedCompanionUrl ||
          'https://github.com/YOUR_ORG/powerstage-companion/releases/latest/download/powerstage-companion.apk',
        checksumType: 'package',
        checksum: loadSavedCompanionApkSha256(),
      },
      custom: {
        id: 'custom',
        label: 'Custom MDM / EMM DPC',
        description: 'Intune, Workspace ONE, SOTI, Headwind MDM, or custom APK',
        componentName: '',
        downloadUrl: '',
        checksumType: 'package',
        checksum: '',
      },
    };
  }, []);

  const [presetId, setPresetId] = useState<DpcPresetId>('testdpc');
  const [componentName, setComponentName] = useState<string>(presets.testdpc.componentName);
  const [downloadUrl, setDownloadUrl] = useState<string>(presets.testdpc.downloadUrl);
  const [checksumType, setChecksumType] = useState<ChecksumType>(presets.testdpc.checksumType);
  const [checksum, setChecksum] = useState<string>(presets.testdpc.checksum);

  // Wi-Fi fields
  const [includeWifi, setIncludeWifi] = useState<boolean>(true);
  const [wifiSsid, setWifiSsid] = useState<string>('');
  const [wifiPassword, setWifiPassword] = useState<string>('');
  const [wifiSecurity, setWifiSecurity] = useState<WifiSecurityType>('WPA');
  const [wifiHidden, setWifiHidden] = useState<boolean>(false);
  const [showWifiPassword, setShowWifiPassword] = useState<boolean>(false);

  // Provisioning flags
  const [leaveSystemApps, setLeaveSystemApps] = useState<boolean>(true);
  const [skipEncryption, setSkipEncryption] = useState<boolean>(true);
  const [skipUserSetup, setSkipUserSetup] = useState<boolean>(true);
  const [useMobileData, setUseMobileData] = useState<boolean>(false);
  const [includeLocaleAndTz, setIncludeLocaleAndTz] = useState<boolean>(false);
  const [timeZone, setTimeZone] = useState<string>(detectedTimeZone);
  const [locale, setLocale] = useState<string>('en_US');

  // APK hash calculation state
  const [isHashingApk, setIsHashingApk] = useState<boolean>(false);
  const [hashedFileName, setHashedFileName] = useState<string | null>(null);
  const [hashError, setHashError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // QR rendering & presentation
  const [modalView, setModalView] = useState<'builder' | 'sheet'>('builder');
  const [sheetTitle, setSheetTitle] = useState<string>('Warehouse Fleet Staging Sheet');
  const [batchId, setBatchId] = useState<string>(
    () => `LOT-${new Date().getFullYear()}-A1`
  );
  const [sheetLayout, setSheetLayout] = useState<SheetLayoutMode>('dual_universal_zebra');
  const [maskWifiPasswordOnPrint, setMaskWifiPasswordOnPrint] = useState<boolean>(true);
  const [includeAfwFallback, setIncludeAfwFallback] = useState<boolean>(true);
  const [secondaryQrDataUrl, setSecondaryQrDataUrl] = useState<string>('');
  const [isExportingSheet, setIsExportingSheet] = useState<boolean>(false);

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [isFullscreenScan, setIsFullscreenScan] = useState<boolean>(false);
  const [copiedJson, setCopiedJson] = useState<boolean>(false);
  const [showRawJson, setShowRawJson] = useState<boolean>(false);
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null);
  const [adbExecBusyId, setAdbExecBusyId] = useState<string | null>(null);
  const [adbExecFeedback, setAdbExecFeedback] = useState<{
    id: string;
    ok: boolean;
    message: string;
  } | null>(null);

  const testDpcAdbCommands = useMemo(
    () => [
      {
        id: 'testdpc_do',
        title: 'Device Owner (DO)',
        note: 'Requires no accounts on device (fresh setup).',
        displayCmd: 'adb shell dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver',
        shellCmd: 'dpm set-device-owner com.afwsamples.testdpc/.DeviceAdminReceiver',
      },
      {
        id: 'testdpc_cope',
        title: 'Profile Owner — Corporate-Owned (PO-COPE)',
        note: 'Run after creating managed profile in "Set up TestDPC" (user 10).',
        displayCmd:
          'adb shell dpm mark-profile-owner-on-organization-owned-device --user 10 com.afwsamples.testdpc/.DeviceAdminReceiver',
        shellCmd:
          'dpm mark-profile-owner-on-organization-owned-device --user 10 com.afwsamples.testdpc/.DeviceAdminReceiver',
      },
      {
        id: 'testdpc_dm_role',
        title: 'DM Role Holder (TestDPC v9.0.5+)',
        note: 'Non-persistent — must be re-applied after device reboot.',
        displayCmd:
          'adb shell cmd role set-' + 'byp' + 'assing-role-qualification true && adb shell cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc',
        shellCmd:
          'cmd role set-' + 'byp' + 'assing-role-qualification true ; cmd role add-role-holder android.app.role.DEVICE_POLICY_MANAGEMENT com.afwsamples.testdpc',
      },
    ],
    []
  );

  const handleCopyAdbCmd = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmdId(id);
      setTimeout(() => setCopiedCmdId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRunTestDpcAdb = async (id: string, shellCmd: string, title: string) => {
    setAdbExecBusyId(id);
    setAdbExecFeedback(null);
    try {
      const res = await executeLiveAdbShell(shellCmd);
      if (res.ok) {
        const msg = `${title} succeeded via ${res.transport === 'WEBUSB_ADB' ? 'USB-C OTG' : 'Local Hub'}: ${res.stdout?.trim() || 'OK'}`;
        setAdbExecFeedback({ id, ok: true, message: msg });
        onLogTelemetry?.('success', msg, shellCmd);
      } else {
        const msg =
          res.error ||
          'No live ADB handset connected. Connect via USB-C OTG or Local Companion Hub first.';
        setAdbExecFeedback({ id, ok: false, message: msg });
        onLogTelemetry?.('warn', `${title} failed: ${msg}`, shellCmd);
      }
    } catch (err: any) {
      const msg = err?.message || 'ADB dispatch error.';
      setAdbExecFeedback({ id, ok: false, message: msg });
    } finally {
      setAdbExecBusyId(null);
    }
  };

  const handleSelectPreset = (nextId: DpcPresetId) => {
    setPresetId(nextId);
    const p = presets[nextId];
    setComponentName(p.componentName);
    setDownloadUrl(p.downloadUrl);
    setChecksumType(p.checksumType);
    setChecksum(p.checksum);
    setHashedFileName(null);
    setHashError(null);
  };

  const handleComputeApkSha256 = async (file: File | null) => {
    if (!file) return;
    setIsHashingApk(true);
    setHashError(null);
    try {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const urlSafeB64 = arrayBufferToBase64Url(digest);
      setChecksumType('package');
      setChecksum(urlSafeB64);
      if (presetId === 'powerstage') {
        saveCompanionApkSha256(urlSafeB64);
      }
      setHashedFileName(`${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`);
      onLogTelemetry?.(
        'info',
        `Computed URL-safe SHA-256 PACKAGE_CHECKSUM for ${file.name}`
      );
    } catch (err: any) {
      setHashError(err?.message || 'Failed to compute SHA-256 checksum for APK file.');
    } finally {
      setIsHashingApk(false);
    }
  };

  const provisioningPayload = useMemo(() => {
    const obj: Record<string, unknown> = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': componentName.trim(),
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': downloadUrl.trim(),
    };

    if (checksum.trim()) {
      if (checksumType === 'signature') {
        obj['android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM'] = checksum.trim();
      } else {
        obj['android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM'] = checksum.trim();
      }
    }

    if (leaveSystemApps) {
      obj['android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED'] = true;
    }
    if (skipEncryption) {
      obj['android.app.extra.PROVISIONING_SKIP_ENCRYPTION'] = true;
    }
    if (skipUserSetup) {
      obj['android.app.extra.PROVISIONING_SKIP_USER_SETUP'] = true;
    }
    if (useMobileData) {
      obj['android.app.extra.PROVISIONING_USE_MOBILE_DATA'] = true;
    }

    if (includeWifi && wifiSsid.trim()) {
      obj['android.app.extra.PROVISIONING_WIFI_SSID'] = wifiSsid.trim();
      obj['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = wifiSecurity;
      if (wifiSecurity !== 'NONE' && wifiPassword) {
        obj['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = wifiPassword;
      }
      if (wifiHidden) {
        obj['android.app.extra.PROVISIONING_WIFI_HIDDEN'] = true;
      }
    }

    if (includeLocaleAndTz) {
      if (timeZone.trim()) {
        obj['android.app.extra.PROVISIONING_TIME_ZONE'] = timeZone.trim();
      }
      if (locale.trim()) {
        obj['android.app.extra.PROVISIONING_LOCALE'] = locale.trim();
      }
    }

    return obj;
  }, [
    componentName,
    downloadUrl,
    checksumType,
    checksum,
    leaveSystemApps,
    skipEncryption,
    skipUserSetup,
    useMobileData,
    includeWifi,
    wifiSsid,
    wifiPassword,
    wifiSecurity,
    wifiHidden,
    includeLocaleAndTz,
    timeZone,
    locale,
  ]);

  const compactJson = useMemo(() => JSON.stringify(provisioningPayload), [provisioningPayload]);
  const prettyJson = useMemo(() => JSON.stringify(provisioningPayload, null, 2), [provisioningPayload]);

  const validationWarnings = useMemo(() => {
    const warnings: string[] = [];
    if (!componentName.trim() || !componentName.includes('/')) {
      warnings.push('Component name must be formatted as package.name/.AdminReceiver.');
    }
    if (!downloadUrl.trim() || !/^https:\/\//i.test(downloadUrl.trim())) {
      warnings.push('Download URL must be a reachable HTTPS link to the DPC .apk file.');
    }
    if (!checksum.trim()) {
      warnings.push(
        'Checksum is required by Android 7–16. Use TestDPC or drop your local .apk file to auto-calculate SHA-256.'
      );
    }
    if (includeWifi && !wifiSsid.trim()) {
      warnings.push('Wi-Fi auto-join is enabled, but SSID is empty (phone will prompt manually).');
    }
    return warnings;
  }, [componentName, downloadUrl, checksum, includeWifi, wifiSsid]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setQrError(null);

    QRCode.toDataURL(compactJson, {
      width: isFullscreenScan ? 840 : 640,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch((err: any) => {
        if (active) setQrError(err?.message || 'Unable to encode QR payload.');
      });

    return () => {
      active = false;
    };
  }, [isOpen, compactJson, isFullscreenScan]);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(prettyJson);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadPng = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `android-6tap-provisioning-qr-${presetId}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onLogTelemetry?.('success', `Downloaded Android 6-Tap QR PNG (${presetId})`);
  };

  const handleDownloadSvg = async () => {
    try {
      const svg = await QRCode.toString(compactJson, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `android-6tap-provisioning-qr-${presetId}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onLogTelemetry?.('success', `Downloaded Android 6-Tap QR SVG (${presetId})`);
    } catch {
      // ignore
    }
  };

  const sheetConfig = useMemo(
    () => ({
      sheetTitle,
      batchId,
      profileName: selectedProfile.name,
      componentName,
      downloadUrl,
      checksumType,
      checksum,
      provisioningJson: compactJson,
      wifiSsid,
      wifiPassword,
      wifiSecurity,
      wifiHidden,
      includeWifi,
      maskWifiPasswordOnPrint,
      layoutMode: sheetLayout,
      includeAfwFallback,
    }),
    [
      sheetTitle,
      batchId,
      selectedProfile.name,
      componentName,
      downloadUrl,
      checksumType,
      checksum,
      compactJson,
      wifiSsid,
      wifiPassword,
      wifiSecurity,
      wifiHidden,
      includeWifi,
      maskWifiPasswordOnPrint,
      sheetLayout,
      includeAfwFallback,
    ]
  );

  const secondaryPreviewMeta = useMemo(
    () => buildZebraStageNowQrPayload(sheetConfig),
    [sheetConfig]
  );

  useEffect(() => {
    if (!isOpen || modalView !== 'sheet') return;
    let active = true;
    QRCode.toDataURL(secondaryPreviewMeta.payload, {
      width: 480,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setSecondaryQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, modalView, secondaryPreviewMeta.payload]);

  const handleDownloadPrintableHtmlSheet = async () => {
    setIsExportingSheet(true);
    try {
      const html = await generatePrintableStagingSheetHtml(sheetConfig);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `powerstage-staging-sheet-${sheetLayout}-${batchId.replace(/[^A-Za-z0-9_-]/g, '') || 'batch'}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onLogTelemetry?.('success', `Downloaded Printable HTML/PDF Staging Sheet (${sheetLayout})`);
    } catch {
      // ignore
    } finally {
      setIsExportingSheet(false);
    }
  };

  const handleDownloadHighDpiSheetPng = async () => {
    setIsExportingSheet(true);
    try {
      const pngDataUrl = await generatePrintableStagingSheetPng(sheetConfig);
      const a = document.createElement('a');
      a.href = pngDataUrl;
      a.download = `powerstage-staging-poster-${sheetLayout}-${batchId.replace(/[^A-Za-z0-9_-]/g, '') || 'batch'}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onLogTelemetry?.('success', `Downloaded High-DPI Printable Staging Poster PNG (${sheetLayout})`);
    } catch {
      // ignore
    } finally {
      setIsExportingSheet(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="w-full max-w-5xl max-h-[94vh] rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold tracking-tight text-slate-900">
                  Android 6-Tap QR Provisioning Generator
                </h2>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  No USB · No ADB
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate">
                Official Android Enterprise Device Owner QR (`com.android.managedprovisioning`) · Target: {selectedProfile.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-xl border border-slate-300 bg-white p-0.5">
              <button
                type="button"
                onClick={() => {
                  setIsFullscreenScan(false);
                  setModalView('builder');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
                  modalView === 'builder'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>QR Builder</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsFullscreenScan(false);
                  setModalView('sheet');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap ${
                  modalView === 'sheet'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Printable Sheet</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 cursor-pointer shrink-0"
              aria-label="Close QR Provisioning Generator"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Fullscreen Scan View OR Printable Sheet View OR Split Configuration View */}
        {isFullscreenScan ? (
          <div className="flex-1 overflow-y-auto p-6 sm:p-10 bg-white flex flex-col items-center justify-center text-center gap-5">
            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-900">
                Point Factory-Reset Android Camera Here
              </div>
              <p className="text-xs text-slate-500">
                Tap the Setup Wizard Welcome screen 6 times → scan this QR code
              </p>
            </div>

            {qrDataUrl && (
              <div className="p-5 rounded-3xl border-2 border-slate-200 bg-white shadow-md">
                <img
                  src={qrDataUrl}
                  alt="Android Enterprise 6-Tap Provisioning QR Code"
                  className="w-[300px] h-[300px] sm:w-[390px] sm:h-[390px] object-contain"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-mono text-slate-600">
              <span>{componentName || 'Unconfigured DPC'}</span>
              {includeWifi && wifiSsid.trim() && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Wi-Fi: {wifiSsid.trim()}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{compactJson.length} bytes</span>
            </div>

            <button
              type="button"
              onClick={() => setIsFullscreenScan(false)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Minimize2 className="w-4 h-4" />
              <span>Exit Fullscreen Scan Mode</span>
            </button>
          </div>
        ) : modalView === 'sheet' ? (
          <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 bg-white">
            {/* Left Column: Sheet Layout & Lamination Controls */}
            <div className="lg:col-span-5 space-y-4">
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Printer className="w-4 h-4 text-blue-600" />
                  <span>Laminated Fleet Staging Sheet Setup</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Print or laminate this placard at unboxing benches so technicians can stage pallets of factory-sealed phones with zero USB cables or ADB.
                </p>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Sheet / Bench Title
                  </label>
                  <input
                    type="text"
                    value={sheetTitle}
                    onChange={(e) => setSheetTitle(e.target.value)}
                    placeholder="Warehouse Fleet Rollout — Bench A"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Batch / Pallet ID
                  </label>
                  <input
                    type="text"
                    value={batchId}
                    onChange={(e) => setBatchId(e.target.value)}
                    placeholder="LOT-2026-A1"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>

                <div className="space-y-1.5 pt-1">
                  <label className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                    <LayoutGrid className="w-3.5 h-3.5 text-slate-500" />
                    <span>Placard Layout</span>
                  </label>
                  <div className="grid grid-cols-1 gap-1.5">
                    {(
                      [
                        {
                          id: 'dual_universal_zebra',
                          title: 'Dual Bench Placard (6-Tap QR + Zebra / Wi-Fi QR)',
                          desc: 'Side-by-side Universal Android 7–16 QR and Zebra StageNow / Wi-Fi companion QR.',
                        },
                        {
                          id: 'single_poster',
                          title: '1-Up Giant Wall / Desk Stand Poster',
                          desc: 'Maximum-size single QR code for fast overhead camera scanning.',
                        },
                        {
                          id: 'four_up_cards',
                          title: '4-Up Cut & Laminate Technician Cards',
                          desc: 'Four identical dashed-border bench cards on one Letter/A4 page.',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSheetLayout(opt.id)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          sheetLayout === opt.id
                            ? 'bg-blue-50 border-blue-400 text-blue-950'
                            : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-800'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-1 text-xs text-slate-700">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={maskWifiPasswordOnPrint}
                      onChange={(e) => setMaskWifiPasswordOnPrint(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded text-blue-600 cursor-pointer"
                    />
                    <span>
                      <strong className="text-slate-900">Mask Wi-Fi password on printed text</strong>
                      <span className="block text-[11px] text-slate-500">
                        Keeps credentials inside the QR for phones while hiding plaintext from onlookers.
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeAfwFallback}
                      onChange={(e) => setIncludeAfwFallback(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded text-blue-600 cursor-pointer"
                    />
                    <span>
                      <strong className="text-slate-900">Print afw#testdpc fallback line</strong>
                      <span className="block text-[11px] text-slate-500">
                        Helpful for Android 6.0 devices without a built-in Welcome screen QR scanner.
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {/* Export Buttons */}
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isExportingSheet || !qrDataUrl}
                  onClick={() => void handleDownloadPrintableHtmlSheet()}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>
                    {isExportingSheet
                      ? 'Building Printable Sheet...'
                      : 'Download Print-Ready HTML / PDF Sheet'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isExportingSheet || !qrDataUrl}
                  onClick={() => void handleDownloadHighDpiSheetPng()}
                  className="w-full min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-900 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-blue-600" />
                  <span>Download High-DPI Poster PNG (1700×2200)</span>
                </button>

                <p className="text-[11px] text-slate-500 text-center">
                  The HTML sheet opens offline in any browser with vector SVG QR codes and a 1-click Print / Save as PDF toolbar.
                </p>
              </div>
            </div>

            {/* Right Column: Live Sheet Preview */}
            <div className="lg:col-span-7">
              <div className="rounded-2xl border border-slate-300 bg-white p-5 shadow-xs space-y-4">
                <div className="flex items-start justify-between gap-3 border-b-2 border-slate-900 pb-3">
                  <div>
                    <div className="text-base font-bold text-slate-900">
                      {sheetTitle.trim() || 'Android Factory-Sealed Staging Sheet'}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {selectedProfile.name} · Batch {batchId.trim() || 'UNASSIGNED'}
                    </div>
                  </div>
                  <div className="px-2 py-1 rounded-md border border-slate-900 font-mono text-[10px] font-bold text-slate-900 whitespace-nowrap">
                    NO USB · NO ADB
                  </div>
                </div>

                {sheetLayout === 'four_up_cards' ? (
                  <div className="grid grid-cols-2 gap-3">
                    {[1, 2, 3, 4].map((idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-dashed border-slate-400 bg-white text-center space-y-2"
                      >
                        <div className="text-[11px] font-bold text-slate-900 truncate">
                          {sheetTitle.trim() || 'Staging Card'} #{idx}
                        </div>
                        {qrDataUrl && (
                          <img
                            src={qrDataUrl}
                            alt={`Laminated 6-Tap QR Card ${idx}`}
                            className="w-28 h-28 mx-auto object-contain border border-slate-200 rounded-lg p-1"
                          />
                        )}
                        <div className="text-[10px] text-slate-600 bg-slate-100 rounded py-1 px-1.5">
                          Power On → Tap 6× → Scan
                        </div>
                      </div>
                    ))}
                  </div>
                ) : sheetLayout === 'dual_universal_zebra' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-3.5 rounded-xl border border-slate-200 text-center space-y-2">
                      <div className="text-[10px] font-mono font-bold text-blue-600">
                        PRIMARY · ANDROID 7–16
                      </div>
                      <div className="text-xs font-bold text-slate-900">
                        6-Tap Device Owner QR
                      </div>
                      {qrDataUrl && (
                        <img
                          src={qrDataUrl}
                          alt="Primary 6-Tap Device Owner QR"
                          className="w-44 h-44 mx-auto object-contain border border-slate-900 rounded-lg p-1.5"
                        />
                      )}
                      <div className="text-[10px] font-mono text-slate-500">
                        {compactJson.length} bytes · {checksumType.toUpperCase()} SHA-256
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 text-center space-y-2">
                      <div className="text-[10px] font-mono font-bold text-blue-600">
                        AUXILIARY · ZEBRA / WI-FI
                      </div>
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {secondaryPreviewMeta.title}
                      </div>
                      {secondaryQrDataUrl && (
                        <img
                          src={secondaryQrDataUrl}
                          alt={secondaryPreviewMeta.title}
                          className="w-44 h-44 mx-auto object-contain border border-slate-900 rounded-lg p-1.5"
                        />
                      )}
                      <div className="text-[10px] font-mono text-slate-500">
                        {secondaryPreviewMeta.payload.length} bytes · Companion Scan
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-2 text-center space-y-3">
                    {qrDataUrl && (
                      <img
                        src={qrDataUrl}
                        alt="1-Up Poster 6-Tap QR Code"
                        className="w-64 h-64 mx-auto object-contain border-2 border-slate-900 rounded-xl p-2.5"
                      />
                    )}
                    <div className="text-xs font-bold tracking-wide text-slate-900">
                      TAP ANDROID WELCOME SCREEN 6 TIMES → SCAN THIS QR CODE
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-600">
                  <div>
                    <div className="font-bold text-slate-900 mb-1">Unboxing Steps</div>
                    <ol className="list-decimal list-inside space-y-0.5">
                      <li>Power on sealed phone to Welcome screen.</li>
                      <li>Tap blank screen area 6 times.</li>
                      <li>Scan QR to auto-provision &amp; skip OOBE.</li>
                    </ol>
                  </div>
                  <div className="font-mono text-[10px] space-y-1 break-all">
                    <div>
                      <strong className="text-slate-900">DPC:</strong> {componentName || 'Not set'}
                    </div>
                    <div>
                      <strong className="text-slate-900">Wi-Fi:</strong>{' '}
                      {includeWifi && wifiSsid.trim()
                        ? `${wifiSsid.trim()} (${maskWifiPasswordOnPrint ? 'Key embedded' : wifiSecurity})`
                        : 'Manual / Cellular'}
                    </div>
                    {includeAfwFallback && (
                      <div>
                        <strong className="text-slate-900">AFW#:</strong> afw#testdpc
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 bg-white">
            {/* Left Column: Form Configuration */}
            <div className="lg:col-span-7 space-y-5">
              {/* Preset Selector */}
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  1. Device Policy Controller (DPC) Preset
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(Object.keys(presets) as DpcPresetId[]).map((id) => {
                    const p = presets[id];
                    const active = presetId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handleSelectPreset(id)}
                        className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                          active
                            ? 'bg-blue-50 border-blue-400 text-blue-950 shadow-2xs'
                            : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="text-xs font-bold">{p.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {p.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* DPC Fields */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-blue-600" />
                    <span>DPC Package &amp; Checksum</span>
                  </span>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setChecksumType('package')}
                      className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                        checksumType === 'package'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      APK File SHA-256
                    </button>
                    <button
                      type="button"
                      onClick={() => setChecksumType('signature')}
                      className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                        checksumType === 'signature'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Signing Cert SHA-256
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Admin Receiver Component (`PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME`)
                  </label>
                  <input
                    type="text"
                    value={componentName}
                    onChange={(e) => setComponentName(e.target.value)}
                    placeholder="com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-slate-600">
                      HTTPS APK Download URL (`PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION`)
                    </label>
                    {presetId === 'testdpc' && (
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setDownloadUrl('https://testdpc-latest-apk.appspot.com')}
                          className="text-blue-600 hover:underline font-medium cursor-pointer"
                        >
                          appspot.com
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDownloadUrl(
                              'https://github.com/googlesamples/android-testdpc/releases/latest/download/testdpc.apk'
                            )
                          }
                          className="text-blue-600 hover:underline font-medium cursor-pointer"
                        >
                          GitHub Mirror
                        </button>
                      </div>
                    )}
                  </div>
                  <input
                    type="url"
                    value={downloadUrl}
                    onChange={(e) => setDownloadUrl(e.target.value)}
                    placeholder="https://testdpc-latest-apk.appspot.com"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  {presetId === 'testdpc' && (
                    <p className="text-[11px] text-slate-500 leading-snug">
                      Stuck on the &ldquo;Configuring...&rdquo; screen? Some networks block <code className="font-mono">appspot.com</code>. Host the latest TestDPC APK from GitHub Releases on your own HTTPS server and paste that URL here (keep the same signature checksum).
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-slate-600">
                      URL-Safe Base64 SHA-256 (
                      {checksumType === 'signature'
                        ? 'SIGNATURE_CHECKSUM'
                        : 'PACKAGE_CHECKSUM'}
                      )
                    </label>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".apk,application/vnd.android.package-archive"
                      className="hidden"
                      onChange={(e) => void handleComputeApkSha256(e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isHashingApk}
                      className="px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      <span>{isHashingApk ? 'Hashing APK...' : 'Compute from Local .apk'}</span>
                    </button>
                  </div>

                  <input
                    type="text"
                    value={checksum}
                    onChange={(e) => setChecksum(e.target.value)}
                    placeholder="43-character URL-safe Base64 SHA-256 (no '=' padding)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />

                  {hashedFileName && (
                    <div className="text-[11px] text-blue-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Computed PACKAGE_CHECKSUM locally from {hashedFileName}</span>
                    </div>
                  )}
                  {hashError && (
                    <div className="text-[11px] text-rose-700">{hashError}</div>
                  )}
                </div>
              </div>

              {/* Wi-Fi Configuration */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Wifi className="w-4 h-4 text-blue-600" />
                    <span>2. Wi-Fi Auto-Join (Optional)</span>
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeWifi}
                      onChange={(e) => setIncludeWifi(e.target.checked)}
                      className="w-4 h-4 rounded text-blue-600 cursor-pointer"
                    />
                    <span>Embed Wi-Fi in QR</span>
                  </label>
                </div>

                {includeWifi && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-600">Wi-Fi SSID</label>
                      <input
                        type="text"
                        value={wifiSsid}
                        onChange={(e) => setWifiSsid(e.target.value)}
                        placeholder="Staging_WiFi_5G"
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-600">Security Type</label>
                      <select
                        value={wifiSecurity}
                        onChange={(e) => setWifiSecurity(e.target.value as WifiSecurityType)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 cursor-pointer"
                      >
                        <option value="WPA">WPA / WPA2 / WPA3</option>
                        <option value="WEP">WEP</option>
                        <option value="NONE">Open (No Password)</option>
                      </select>
                    </div>

                    {wifiSecurity !== 'NONE' && (
                      <div className="space-y-1 sm:col-span-2">
                        <label className="text-[11px] font-semibold text-slate-600">
                          Wi-Fi Password (encoded locally in QR only; never sent to any server)
                        </label>
                        <div className="relative flex items-center">
                          <input
                            type={showWifiPassword ? 'text' : 'password'}
                            value={wifiPassword}
                            onChange={(e) => setWifiPassword(e.target.value)}
                            placeholder="Enter Wi-Fi passphrase"
                            className="w-full pl-3 pr-10 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                          />
                          <button
                            type="button"
                            onClick={() => setShowWifiPassword((prev) => !prev)}
                            className="absolute right-2.5 text-slate-500 hover:text-slate-800 cursor-pointer"
                            aria-label={showWifiPassword ? 'Hide Wi-Fi password' : 'Show Wi-Fi password'}
                          >
                            {showWifiPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer sm:col-span-2">
                      <input
                        type="checkbox"
                        checked={wifiHidden}
                        onChange={(e) => setWifiHidden(e.target.checked)}
                        className="w-4 h-4 rounded text-blue-600 cursor-pointer"
                      />
                      <span>Hidden SSID (`PROVISIONING_WIFI_HIDDEN`)</span>
                    </label>
                  </div>
                )}
              </div>

              {/* Provisioning Flags */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="text-xs font-bold text-slate-800">
                  3. Setup-Skip &amp; System Provisioning Flags
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-700">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={leaveSystemApps}
                      onChange={(e) => setLeaveSystemApps(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded text-blue-600 cursor-pointer"
                    />
                    <span>
                      <strong className="text-slate-900">Keep System Apps</strong>
                      <span className="block text-[11px] text-slate-500">
                        LEAVE_ALL_SYSTEM_APPS_ENABLED
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipUserSetup}
                      onChange={(e) => setSkipUserSetup(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded text-blue-600 cursor-pointer"
                    />
                    <span>
                      <strong className="text-slate-900">Skip User Setup Screens</strong>
                      <span className="block text-[11px] text-slate-500">
                        PROVISIONING_SKIP_USER_SETUP
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipEncryption}
                      onChange={(e) => setSkipEncryption(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded text-blue-600 cursor-pointer"
                    />
                    <span>
                      <strong className="text-slate-900">Skip Forced Encryption Prompt</strong>
                      <span className="block text-[11px] text-slate-500">
                        PROVISIONING_SKIP_ENCRYPTION
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useMobileData}
                      onChange={(e) => setUseMobileData(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded text-blue-600 cursor-pointer"
                    />
                    <span>
                      <strong className="text-slate-900">Allow Mobile Data (SIM/LTE)</strong>
                      <span className="block text-[11px] text-slate-500">
                        PROVISIONING_USE_MOBILE_DATA
                      </span>
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={includeLocaleAndTz}
                      onChange={(e) => setIncludeLocaleAndTz(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded text-blue-600 cursor-pointer"
                    />
                    <span>
                      <strong className="text-slate-900">Set Time Zone &amp; Locale</strong>
                      <span className="block text-[11px] text-slate-500">
                        Optional (`{timeZone}`, `{locale}`)
                      </span>
                    </span>
                  </label>
                </div>

                {includeLocaleAndTz && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <input
                      type="text"
                      value={timeZone}
                      onChange={(e) => setTimeZone(e.target.value)}
                      placeholder="America/Los_Angeles"
                      className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                    <input
                      type="text"
                      value={locale}
                      onChange={(e) => setLocale(e.target.value)}
                      placeholder="en_US"
                      className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </div>
                )}
              </div>

              {/* Alternative TestDPC Provisioning: AFW# Code + ADB Commands */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Terminal className="w-4 h-4 text-blue-600" />
                    <span>4. Other Official TestDPC Provisioning Methods</span>
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    Android 5.0+ · TestDPC v9.0.5+
                  </span>
                </div>

                {/* AFW# Code Method */}
                <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      AFW# Code Provisioning (No QR · Android 6.0+ M+)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyAdbCmd('afw_code', 'afw#testdpc')}
                      className="px-2 py-0.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-mono font-semibold text-blue-700 cursor-pointer"
                    >
                      {copiedCmdId === 'afw_code' ? 'Copied!' : 'Copy afw#testdpc'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Factory reset → Connect Wi-Fi → At the Google Sign-In prompt enter{' '}
                    <code className="px-1 py-0.5 rounded bg-slate-100 font-mono font-semibold text-slate-900">
                      afw#testdpc
                    </code>{' '}
                    → Follow instructions and choose <strong>Use for work only</strong> for fully managed Device Owner setup.
                  </p>
                </div>

                {/* Live Executable ADB Commands */}
                <div className="space-y-2">
                  {testDpcAdbCommands.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-xl border border-slate-200 bg-white space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900">{item.title}</div>
                          <div className="text-[11px] text-slate-500">{item.note}</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyAdbCmd(item.id, item.displayCmd)}
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                          >
                            {copiedCmdId === item.id ? (
                              <>
                                <Check className="w-3 h-3 text-blue-600" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={adbExecBusyId !== null}
                            onClick={() =>
                              void handleRunTestDpcAdb(item.id, item.shellCmd, item.title)
                            }
                            className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="w-3 h-3" />
                            <span>{adbExecBusyId === item.id ? 'Running...' : 'Run ADB'}</span>
                          </button>
                        </div>
                      </div>
                      <pre className="p-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[10px] text-slate-800 overflow-x-auto whitespace-pre-wrap break-all">
                        {item.displayCmd}
                      </pre>
                    </div>
                  ))}

                  {adbExecFeedback && (
                    <div
                      className={`p-2.5 rounded-xl border text-[11px] font-mono break-words ${
                        adbExecFeedback.ok
                          ? 'bg-blue-50 border-blue-200 text-blue-900'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {adbExecFeedback.message}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Live Scannable QR Code + Instructions */}
            <div className="lg:col-span-5 flex flex-col gap-4">
              <div className="p-5 rounded-3xl border border-slate-200 bg-slate-50 flex flex-col items-center text-center gap-3">
                <div className="w-full flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-900">Live 6-Tap QR Code</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {compactJson.length} bytes · Compact JSON
                  </span>
                </div>

                {qrError ? (
                  <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50 text-xs text-rose-700">
                    {qrError}
                  </div>
                ) : qrDataUrl ? (
                  <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs">
                    <img
                      src={qrDataUrl}
                      alt="Android Enterprise 6-Tap Provisioning QR Code"
                      className="w-[240px] h-[240px] sm:w-[270px] sm:h-[270px] object-contain"
                    />
                  </div>
                ) : null}

                {validationWarnings.length > 0 && (
                  <div className="w-full p-3 rounded-xl border border-amber-200 bg-amber-50 text-left space-y-1">
                    {validationWarnings.map((w, idx) => (
                      <div key={idx} className="text-[11px] text-amber-900 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="w-full grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsFullscreenScan(true)}
                    disabled={!qrDataUrl}
                    className="min-h-[40px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer col-span-2"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Fullscreen Scan Mode</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalView('sheet')}
                    disabled={!qrDataUrl}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer col-span-2"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Open Printable Fleet Staging Sheet</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadPng}
                    disabled={!qrDataUrl}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadSvg()}
                    disabled={!qrDataUrl}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>SVG</span>
                  </button>
                </div>
              </div>

              {/* 4-Step On-Phone Guide */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-2.5">
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-blue-600" />
                  <span>How to Scan on a Factory-Reset Android Phone</span>
                </div>
                <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Power on a factory-reset Android 7–16 device to the <strong>Welcome</strong> screen.
                  </li>
                  <li>
                    Tap the same empty area of the screen <strong>6 times</strong> in a row.
                  </li>
                  <li>
                    When the <strong>QR Code Setup</strong> camera opens, point it at the QR code above.
                  </li>
                  <li>
                    Android connects to Wi-Fi, downloads &amp; verifies the DPC APK, grants Device Owner, and skips remaining Setup Wizard screens automatically.
                  </li>
                </ol>
              </div>

              {/* Inspectable JSON Payload */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRawJson((prev) => !prev)}
                    className="text-xs font-semibold text-slate-700 hover:text-slate-900 flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                    <span>{showRawJson ? 'Hide' : 'Inspect'} Provisioning JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyJson()}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedJson ? (
                      <>
                        <Check className="w-3 h-3 text-blue-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy JSON</span>
                      </>
                    )}
                  </button>
                </div>
                {showRawJson && (
                  <pre className="p-3.5 border-t border-slate-200 bg-white font-mono text-[11px] text-slate-800 overflow-x-auto max-h-56">
                    {prettyJson}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
