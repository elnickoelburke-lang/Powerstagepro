/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from 'react';
import {
  X,
  QrCode,
  Download,
  Copy,
  Check,
  Wifi,
  Building2,
  Sliders,
  Smartphone,
  FileCode,
  Upload,
  ShieldCheck,
  AlertTriangle,
  KeyRound,
} from 'lucide-react';
import { OEMProfile } from '../types';
import { QrCodeGenerator } from './QrCodeGenerator';

interface EnterpriseMdmProvisionerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
}

type MdmPlatformId = 'intune' | 'soti' | 'workspace_one' | 'esper' | 'knox' | 'testdpc';
type ProvisioningMode = 'enrollment_token' | 'signed_apk' | 'afw_code';

interface MdmPlatformSpec {
  id: MdmPlatformId;
  name: string;
  afwCode: string;
  dpcComponent: string;
  defaultDownloadUrl: string;
  verifiedSignatureChecksum?: string;
  supportsCloudDpcToken: boolean;
  subtitle: string;
  notes: string;
}

// Official verified Google CloudDPC & TestDPC signature checksums (Base64URL SHA-256)
const GOOGLE_CLOUDDPC_COMPONENT =
  'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver';
const GOOGLE_CLOUDDPC_URL = 'https://play.google.com/managed/downloadManagingApp?identifier=setup';
const GOOGLE_CLOUDDPC_SIG_CHECKSUM = 'I5YvS0O5hXY46mb01BlRjq4oJJGs2kuUcHvVkAPEXlg';

const MDM_PLATFORMS: Record<MdmPlatformId, MdmPlatformSpec> = {
  intune: {
    id: 'intune',
    name: 'Microsoft Intune',
    afwCode: 'afw#setup',
    dpcComponent: GOOGLE_CLOUDDPC_COMPONENT,
    defaultDownloadUrl: GOOGLE_CLOUDDPC_URL,
    verifiedSignatureChecksum: GOOGLE_CLOUDDPC_SIG_CHECKSUM,
    supportsCloudDpcToken: true,
    subtitle: 'CloudDPC / Entra Shared',
    notes:
      'Paste your Intune Dedicated/Fully Managed enrollment token (from Intune Admin Center -> Enrollment -> Android Enterprise) for instant factory-sealed 6-Tap QR provisioning.',
  },
  soti: {
    id: 'soti',
    name: 'SOTI MobiControl',
    afwCode: 'afw#mobicontrol',
    dpcComponent: 'net.soti.mobicontrol.androidwork/.DeviceAdminReceiver',
    defaultDownloadUrl: '',
    supportsCloudDpcToken: false,
    subtitle: 'afw#mobicontrol / Agent APK',
    notes:
      'Use afw#mobicontrol at the Google Sign-In screen, or drop your signed SOTI Android Enterprise Agent .apk below to compute its exact Base64URL SHA-256 checksum for 6-Tap QR.',
  },
  workspace_one: {
    id: 'workspace_one',
    name: 'Workspace ONE',
    afwCode: 'afw#hub',
    dpcComponent: 'com.airwatch.androidagent/com.airwatch.agent.DeviceAdministratorReceiver',
    defaultDownloadUrl: '',
    supportsCloudDpcToken: false,
    subtitle: 'Intelligent Hub / afw#hub',
    notes:
      'Use afw#hub at OOBE, or drop your signed Omnissa Intelligent Hub .apk + HTTPS URL below to embed a verified Base64URL SHA-256 checksum and server URL into the QR.',
  },
  esper: {
    id: 'esper',
    name: 'Esper.io',
    afwCode: 'afw#esper',
    dpcComponent: 'io.esper.agent/.DeviceAdminReceiver',
    defaultDownloadUrl: '',
    supportsCloudDpcToken: true,
    subtitle: 'Seamless / afw#esper',
    notes:
      'Use afw#esper, paste an Esper Seamless / AMAPI enrollment token, or hash your signed Esper Agent .apk below to generate a verified 6-Tap provisioning QR.',
  },
  knox: {
    id: 'knox',
    name: 'Samsung Knox',
    afwCode: 'afw#knox',
    dpcComponent: 'com.sec.knox.kmm/.DeviceAdminReceiver',
    defaultDownloadUrl: '',
    supportsCloudDpcToken: false,
    subtitle: 'Knox Manage / KME',
    notes:
      'For bulk Samsung fleets, export the KME Bulk CSV from Cloud Fleet Inventory; for 6-Tap QR bench staging, drop your signed Knox Manage .apk below to hash its SHA-256.',
  },
  testdpc: {
    id: 'testdpc',
    name: 'Google TestDPC',
    afwCode: 'afw#testdpc',
    dpcComponent: 'com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver',
    defaultDownloadUrl: 'https://testdpc-latest-apk.appspot.com',
    verifiedSignatureChecksum: 'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=',
    supportsCloudDpcToken: false,
    subtitle: 'Verified AOSP DPC',
    notes:
      'Uses Google’s official TestDPC APK URL and verified Base64URL signing certificate SHA-256 — immediately scannable on factory-sealed Android 7+ hardware.',
  },
};

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const EnterpriseMdmProvisionerModal: React.FC<EnterpriseMdmProvisionerModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
}) => {
  void selectedProfile;
  const [activeTab, setActiveTab] = useState<'qr' | 'config' | 'json'>('qr');
  const [selectedMdm, setSelectedMdm] = useState<MdmPlatformId>('intune');
  const [mode, setMode] = useState<ProvisioningMode>('enrollment_token');

  // Real enrollment inputs (no fake placeholder hashes!)
  const [enrollmentToken, setEnrollmentToken] = useState<string>('');
  const [customDownloadUrl, setCustomDownloadUrl] = useState<string>('');
  const [customChecksum, setCustomChecksum] = useState<string>('');
  const [checksumKind, setChecksumKind] = useState<'signature' | 'package'>('package');
  const [hashedFileName, setHashedFileName] = useState<string | null>(null);
  const [tenantServerUrl, setTenantServerUrl] = useState<string>('');
  const [groupId, setGroupId] = useState<string>('');

  // Pre-staged Corporate Wi-Fi
  const [includeWifi, setIncludeWifi] = useState<boolean>(true);
  const [wifiSsid, setWifiSsid] = useState<string>('');
  const [wifiPassword, setWifiPassword] = useState<string>('');
  const [wifiSecurity, setWifiSecurity] = useState<'WPA' | 'WEP' | 'NONE'>('WPA');
  const [isWifiHidden, setIsWifiHidden] = useState<boolean>(false);

  // Provisioning flags
  const [leaveSystemApps, setLeaveSystemApps] = useState<boolean>(true);
  const [skipEncryption, setSkipEncryption] = useState<boolean>(true);
  const [skipUserSetup, setSkipUserSetup] = useState<boolean>(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const apkInputRef = useRef<HTMLInputElement | null>(null);

  const platform = MDM_PLATFORMS[selectedMdm];

  const handleSelectPlatform = (id: MdmPlatformId) => {
    setSelectedMdm(id);
    const spec = MDM_PLATFORMS[id];
    if (id === 'testdpc') {
      setMode('signed_apk');
    } else if (spec.supportsCloudDpcToken) {
      setMode('enrollment_token');
    } else {
      setMode('signed_apk');
    }
  };

  const handleHashLocalApk = async (file: File | null) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      setCustomChecksum(arrayBufferToBase64Url(digest));
      setChecksumKind('package');
      setHashedFileName(`${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`);
    } catch {
      setHashedFileName('Failed to hash selected file.');
    }
  };

  const { provisioningPayload, readiness } = useMemo(() => {
    const useTokenFlow = mode === 'enrollment_token' && platform.supportsCloudDpcToken;
    const isTestDpc = selectedMdm === 'testdpc';

    const component = useTokenFlow ? GOOGLE_CLOUDDPC_COMPONENT : platform.dpcComponent;
    const downloadUrl = useTokenFlow
      ? GOOGLE_CLOUDDPC_URL
      : isTestDpc
      ? platform.defaultDownloadUrl
      : customDownloadUrl.trim();
    const resolvedChecksum = useTokenFlow
      ? GOOGLE_CLOUDDPC_SIG_CHECKSUM
      : isTestDpc
      ? platform.verifiedSignatureChecksum || ''
      : customChecksum.trim();
    const isSigChecksum = useTokenFlow || isTestDpc || checksumKind === 'signature';

    const payload: Record<string, unknown> = {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME': component,
      ...(downloadUrl
        ? { 'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION': downloadUrl }
        : {}),
      ...(resolvedChecksum
        ? {
            [isSigChecksum
              ? 'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM'
              : 'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_CHECKSUM']: resolvedChecksum,
          }
        : {}),
      'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': leaveSystemApps,
      'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': skipEncryption,
      'android.app.extra.PROVISIONING_SKIP_USER_SETUP': skipUserSetup,
    };

    if (includeWifi && wifiSsid.trim()) {
      payload['android.app.extra.PROVISIONING_WIFI_SSID'] = wifiSsid.trim();
      payload['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = wifiSecurity;
      if (wifiSecurity !== 'NONE' && wifiPassword) {
        payload['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = wifiPassword;
      }
      if (isWifiHidden) {
        payload['android.app.extra.PROVISIONING_WIFI_HIDDEN'] = true;
      }
    }

    const extras: Record<string, unknown> = {};
    if (useTokenFlow && enrollmentToken.trim()) {
      extras['com.google.android.apps.work.clouddpc.EXTRA_ENROLLMENT_TOKEN'] =
        enrollmentToken.trim();
    }
    if (tenantServerUrl.trim()) {
      extras.server = tenantServerUrl.trim();
    }
    if (groupId.trim()) {
      extras.gid = groupId.trim();
    }
    if (Object.keys(extras).length > 0) {
      payload['android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE'] = extras;
    }

    // Readiness check so nobody scans an incomplete QR
    const missing: string[] = [];
    if (mode === 'afw_code') {
      return {
        provisioningPayload: payload,
        readiness: {
          ready: true,
          summary: `Type ${platform.afwCode} on the Android Google Sign-In screen — no APK hosting or checksum required.`,
          missing: [] as string[],
        },
      };
    }

    if (useTokenFlow) {
      if (!enrollmentToken.trim()) {
        missing.push(`Paste your real ${platform.name} Enrollment Token`);
      }
    } else if (!isTestDpc) {
      if (!/^https:\/\//i.test(downloadUrl)) {
        missing.push('Enter a valid HTTPS URL hosting the signed DPC .apk');
      }
      if (!resolvedChecksum) {
        missing.push('Drop your signed DPC .apk below (or paste its Base64URL SHA-256 checksum)');
      }
    }

    return {
      provisioningPayload: payload,
      readiness: {
        ready: missing.length === 0,
        summary:
          missing.length === 0
            ? `Verified & Hardware-Scannable Ready (${isSigChecksum ? 'Signature Checksum' : 'Package SHA-256'})`
            : `Action needed before scanning on hardware: ${missing.join(' · ')}`,
        missing,
      },
    };
  }, [
    mode,
    platform,
    selectedMdm,
    customDownloadUrl,
    customChecksum,
    checksumKind,
    leaveSystemApps,
    skipEncryption,
    skipUserSetup,
    includeWifi,
    wifiSsid,
    wifiSecurity,
    wifiPassword,
    isWifiHidden,
    enrollmentToken,
    tenantServerUrl,
    groupId,
  ]);

  if (!isOpen) return null;

  const jsonString = JSON.stringify(provisioningPayload, null, 2);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `powerstage-6tap-${selectedMdm}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-white border border-slate-200 rounded-3xl shadow-2xl overflow-hidden my-6 text-slate-900 flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-600 shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 tracking-tight truncate">
                Verified 6-Tap UEM Enrollment QR Builder
              </h2>
              <p className="text-xs text-slate-600 truncate">
                Zero placeholder checksums — supports real CloudDPC tokens, local .apk SHA-256 hashing, and afw# codes.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="px-6 pt-3 flex items-center justify-between gap-2 border-b border-slate-200 text-xs bg-white">
          <div className="flex items-center gap-2">
            {(
              [
                { id: 'qr', label: '6-Tap QR & Readiness', icon: QrCode },
                { id: 'config', label: 'Wi-Fi & Provisioning Flags', icon: Sliders },
                { id: 'json', label: 'Raw Provisioning JSON', icon: FileCode },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`pb-3 px-3 font-semibold border-b-2 transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                    activeTab === t.id
                      ? 'border-blue-600 text-blue-700'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
          <span
            className={`text-xs font-semibold pb-3 whitespace-nowrap ${
              readiness.ready ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {readiness.ready ? 'Hardware-Scannable Ready' : 'Input Required'}
          </span>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 bg-white">
          {/* Platform Selector */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
            {(Object.keys(MDM_PLATFORMS) as MdmPlatformId[]).map((id) => {
              const spec = MDM_PLATFORMS[id];
              const active = selectedMdm === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectPlatform(id)}
                  className={`px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <div className="font-semibold truncate">{spec.name}</div>
                  <div
                    className={`text-[10px] font-mono truncate mt-0.5 ${
                      active ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {spec.afwCode}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Provisioning Mode Selector */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs">
              {platform.supportsCloudDpcToken && (
                <button
                  type="button"
                  onClick={() => setMode('enrollment_token')}
                  className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer whitespace-nowrap ${
                    mode === 'enrollment_token'
                      ? 'bg-white text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  CloudDPC Token QR
                </button>
              )}
              <button
                type="button"
                onClick={() => setMode('signed_apk')}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer whitespace-nowrap ${
                  mode === 'signed_apk'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Signed DPC APK + SHA-256
              </button>
              <button
                type="button"
                onClick={() => setMode('afw_code')}
                className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer whitespace-nowrap ${
                  mode === 'afw_code'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Zero-URL afw# Code
              </button>
            </div>

            <p className="text-xs text-slate-600 max-w-lg">{platform.notes}</p>
          </div>

          {/* Readiness Banner */}
          <div
            className={`px-4 py-2.5 rounded-xl border text-xs flex items-center gap-2 ${
              readiness.ready
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {readiness.ready ? (
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            )}
            <span>{readiness.summary}</span>
          </div>

          {/* TAB 1: QR & VERIFICATION */}
          {activeTab === 'qr' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Left: Real Input Controls */}
              <div className="md:col-span-7 space-y-4 text-xs">
                {mode === 'afw_code' ? (
                  <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                    <div className="text-sm font-semibold text-slate-900">
                      Zero-URL Enrollment Identifier ({platform.name})
                    </div>
                    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white border border-slate-300">
                      <code className="font-mono text-base font-bold text-blue-700">
                        {platform.afwCode}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopy('afw', platform.afwCode)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedKey === 'afw' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>Copy Code</span>
                      </button>
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5 text-slate-700 leading-relaxed">
                      <li>Power on a factory-reset Android phone and connect to Wi-Fi.</li>
                      <li>
                        On the <strong>Google Account Sign-In</strong> screen, type{' '}
                        <code className="font-mono font-semibold text-slate-900">
                          {platform.afwCode}
                        </code>{' '}
                        and tap Next.
                      </li>
                      <li>
                        Android automatically downloads the official {platform.name} DPC directly from Google Play and assigns Device Owner.
                      </li>
                    </ol>
                  </div>
                ) : mode === 'enrollment_token' && platform.supportsCloudDpcToken ? (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-blue-600" />
                        <span>{platform.name} / AMAPI Enrollment Token *</span>
                      </label>
                      <input
                        type="text"
                        value={enrollmentToken}
                        onChange={(e) => setEnrollmentToken(e.target.value)}
                        placeholder="e.g. ABCDE-12345-FGHIJ-67890 (from Intune / Esper / AMAPI)"
                        className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
                      />
                    </div>
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] space-y-1 text-slate-700">
                      <div>
                        Component: <strong className="text-slate-900">{GOOGLE_CLOUDDPC_COMPONENT}</strong>
                      </div>
                      <div>
                        Verified Sig SHA-256:{' '}
                        <strong className="text-emerald-700">{GOOGLE_CLOUDDPC_SIG_CHECKSUM}</strong>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {selectedMdm === 'testdpc' ? (
                      <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-xs text-emerald-900 space-y-1">
                        <div className="font-semibold">Official Verified Google TestDPC</div>
                        <div className="font-mono text-[11px] break-all">
                          URL: {platform.defaultDownloadUrl}
                        </div>
                        <div className="font-mono text-[11px] break-all">
                          Signature SHA-256: {platform.verifiedSignatureChecksum}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1">
                          <label className="text-[11px] font-semibold text-slate-700">
                            Hosted Signed DPC APK URL (HTTPS) *
                          </label>
                          <input
                            type="url"
                            value={customDownloadUrl}
                            onChange={(e) => setCustomDownloadUrl(e.target.value)}
                            placeholder={`https://cdn.yourcompany.com/dpc/${selectedMdm}-agent-signed.apk`}
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[11px] font-semibold text-slate-700">
                              Base64URL SHA-256 Checksum *
                            </label>
                            <button
                              type="button"
                              onClick={() => apkInputRef.current?.click()}
                              className="text-xs font-semibold text-blue-700 hover:text-blue-900 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>Hash Local .apk File</span>
                            </button>
                            <input
                              ref={apkInputRef}
                              type="file"
                              accept=".apk"
                              className="hidden"
                              onChange={(e) => void handleHashLocalApk(e.target.files?.[0] || null)}
                            />
                          </div>
                          <input
                            type="text"
                            value={customChecksum}
                            onChange={(e) => setCustomChecksum(e.target.value)}
                            placeholder="Drop your signed .apk above or paste Base64URL SHA-256"
                            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs text-slate-900"
                          />
                          {hashedFileName && (
                            <div className="text-[11px] text-emerald-700 font-medium">
                              Hashed locally via Web Crypto: {hashedFileName}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold text-slate-600">
                              Tenant Server URL (Optional)
                            </label>
                            <input
                              type="text"
                              value={tenantServerUrl}
                              onChange={(e) => setTenantServerUrl(e.target.value)}
                              placeholder="https://mdm.yourcompany.com"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] font-semibold text-slate-600">
                              Enrollment Group ID (Optional)
                            </label>
                            <input
                              type="text"
                              value={groupId}
                              onChange={(e) => setGroupId(e.target.value)}
                              placeholder="WAREHOUSE-WEST"
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                            />
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-blue-600" />
                    <span>Factory-Sealed 6-Tap Provisioning Steps</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-slate-700">
                    <li>Power on the factory-sealed phone to the Welcome / &quot;Hi there&quot; screen.</li>
                    <li>Tap any empty area of the Welcome screen 6 times rapidly to launch the QR scanner.</li>
                    <li>Scan the QR code on the right to connect Wi-Fi and provision {platform.name} as Device Owner.</li>
                  </ol>
                </div>
              </div>

              {/* Right: Live QR Preview */}
              <div className="md:col-span-5 flex flex-col items-center justify-center p-5 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <QrCodeGenerator
                  payload={provisioningPayload}
                  title={`${platform.name} 6-Tap QR`}
                  subtitle={
                    readiness.ready
                      ? 'Verified Android Enterprise Payload'
                      : 'Complete required fields on the left before scanning'
                  }
                  size={220}
                />
                <div className="flex items-center gap-2 w-full">
                  <button
                    type="button"
                    onClick={() => void handleCopy('json_btn', jsonString)}
                    className="flex-1 min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'json_btn' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>Copy JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download JSON</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: WI-FI & PROVISIONING FLAGS */}
          {activeTab === 'config' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                  <div className="flex items-center gap-2 font-semibold text-slate-900">
                    <Wifi className="w-4 h-4 text-blue-600" />
                    <span>Pre-Staged Bench Wi-Fi</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeWifi}
                      onChange={(e) => setIncludeWifi(e.target.checked)}
                      className="rounded text-blue-600"
                    />
                    <span>Embed in QR</span>
                  </label>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">Wi-Fi SSID</label>
                  <input
                    type="text"
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    placeholder="CORP-STAGING-5G"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Security</label>
                    <select
                      value={wifiSecurity}
                      onChange={(e) => setWifiSecurity(e.target.value as 'WPA' | 'WEP' | 'NONE')}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                    >
                      <option value="WPA">WPA / WPA2 / WPA3</option>
                      <option value="WEP">WEP</option>
                      <option value="NONE">Open (No Password)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">Password</label>
                    <input
                      type="password"
                      disabled={wifiSecurity === 'NONE'}
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      placeholder="Bench Wi-Fi password"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs disabled:opacity-50"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isWifiHidden}
                    onChange={(e) => setIsWifiHidden(e.target.checked)}
                    className="rounded text-blue-600"
                  />
                  <span className="text-slate-700">Hidden SSID</span>
                </label>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="font-semibold text-slate-900 pb-2 border-b border-slate-200">
                  Android Enterprise Provisioning Flags
                </div>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-slate-800">Leave all system apps enabled</span>
                  <input
                    type="checkbox"
                    checked={leaveSystemApps}
                    onChange={(e) => setLeaveSystemApps(e.target.checked)}
                    className="rounded text-blue-600"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-slate-800">Skip encryption prompt during OOBE</span>
                  <input
                    type="checkbox"
                    checked={skipEncryption}
                    onChange={(e) => setSkipEncryption(e.target.checked)}
                    className="rounded text-blue-600"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-slate-800">Skip consumer setup screens</span>
                  <input
                    type="checkbox"
                    checked={skipUserSetup}
                    onChange={(e) => setSkipUserSetup(e.target.checked)}
                    className="rounded text-blue-600"
                  />
                </label>
                <div className="pt-2 border-t border-slate-200 space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600">
                    Checksum Key Type (Signed APK Mode)
                  </label>
                  <select
                    value={checksumKind}
                    onChange={(e) => setChecksumKind(e.target.value as 'signature' | 'package')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                  >
                    <option value="package">PACKAGE_CHECKSUM (Exact APK SHA-256)</option>
                    <option value="signature">SIGNATURE_CHECKSUM (Signing Cert SHA-256)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: RAW JSON */}
          {activeTab === 'json' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">
                  Android Enterprise DevicePolicyManager Provisioning Payload
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy('raw_json', jsonString)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold cursor-pointer"
                  >
                    {copiedKey === 'raw_json' ? 'Copied' : 'Copy JSON'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Download .json
                  </button>
                </div>
              </div>
              <pre className="p-4 rounded-2xl bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto max-h-96 leading-relaxed">
                {jsonString}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
