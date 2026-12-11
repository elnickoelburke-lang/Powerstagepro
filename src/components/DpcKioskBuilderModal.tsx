/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  OEMProfile,
  DeviceAdminState,
} from '../types';
import {
  ShieldCheck,
  QrCode,
  Download,
  Check,
  Copy,
  Zap,
  X,
} from 'lucide-react';
import { generateQrSvg } from '../utils/qrCodeGenerator';
import {
  generateAndroidEnterpriseQrPayload,
  generateMultiDeviceShellScript,
  downloadBlob,
  StagingRecipeConfig,
} from '../utils/stagingRecipeExporter';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface DpcKioskBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  adminState?: DeviceAdminState;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

export const DpcKioskBuilderModal: React.FC<DpcKioskBuilderModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
}) => {
  const [isKioskActive, setIsKioskActive] = useState<boolean>(true);
  const [kioskApp, setKioskApp] = useState<string>(selectedProfile.launcherPackage || 'com.powerstage.kiosk');
  const [lockTaskPackages, setLockTaskPackages] = useState<string[]>([
    selectedProfile.launcherPackage || 'com.android.launcher3',
    'com.powerstage.agent',
    'com.android.chrome',
  ]);
  const [newPackageInput, setNewPackageInput] = useState<string>('');
  const [disableStatusBar, setDisableStatusBar] = useState<boolean>(true);
  const [disableKeyguard, setDisableKeyguard] = useState<boolean>(true);
  const [blockUsbStorage, setBlockUsbStorage] = useState<boolean>(true);
  const [blockOverlayWindows, setBlockOverlayWindows] = useState<boolean>(true);
  const [disableUnknownSources, setDisableUnknownSources] = useState<boolean>(true);
  const [disableAdbOnExit, setDisableAdbOnExit] = useState<boolean>(true);
  const [wifiSsid] = useState<string>('ENTERPRISE_STAGING_5G');
  const [wifiPass] = useState<string>('PowerStage2026!');
  const [deviceOwnerComponent] = useState<string>('com.powerstage.agent/.AdminReceiver');
  const [copiedPayload, setCopiedPayload] = useState<boolean>(false);
  const [appliedFeedback, setAppliedFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [isApplying, setIsApplying] = useState<boolean>(false);

  if (!isOpen) return null;

  const currentConfig: StagingRecipeConfig = {
    profileName: selectedProfile.name,
    manufacturer: selectedProfile.manufacturer,
    targetPackage: selectedProfile.setupPackage,
    launcherPackage: selectedProfile.launcherPackage,
    isKioskMode: isKioskActive,
    kioskPackage: kioskApp,
    lockTaskPackages,
    grantedPermissions: [
      'android.permission.WRITE_SECURE_SETTINGS',
      'android.permission.PACKAGE_USAGE_STATS',
      ...(blockOverlayWindows ? [] : ['android.permission.SYSTEM_ALERT_WINDOW']),
      'android.permission.READ_LOGS',
      'android.permission.MANAGE_EXTERNAL_STORAGE',
    ],
    disableKeyguard,
    disableStatusBar,
    deviceOwnerComponent,
    wifiSsid,
    wifiPassword: wifiPass,
    hardening: {
      blockOverlayWindows,
      disableUnknownSources,
      disableAdbOnExit,
      restrictUsbDataSignaling: blockUsbStorage,
      enforceHideOverlayFlag: blockOverlayWindows,
    },
  };

  const qrJsonPayload = generateAndroidEnterpriseQrPayload(currentConfig);
  const qrSvgXml = generateQrSvg(qrJsonPayload, {
    size: 260,
    color: '#0f172a',
    backgroundColor: '#ffffff',
  });

  const handleAddLockTaskPackage = () => {
    const pkg = newPackageInput.trim();
    if (pkg && !lockTaskPackages.includes(pkg)) {
      setLockTaskPackages((prev) => [...prev, pkg]);
      setNewPackageInput('');
    }
  };

  const handleRemoveLockTaskPackage = (pkg: string) => {
    setLockTaskPackages((prev) => prev.filter((p) => p !== pkg));
  };

  const handleCopyJson = () => {
    navigator.clipboard.writeText(qrJsonPayload);
    setCopiedPayload(true);
    setTimeout(() => setCopiedPayload(false), 2000);
  };

  const handleDownloadQrSvg = () => {
    downloadBlob(qrSvgXml, `android_enterprise_qr_${Date.now()}.svg`, 'image/svg+xml');
  };

  const handleDownloadMdmJson = () => {
    downloadBlob(qrJsonPayload, `mdm_profile_${selectedProfile.name.toLowerCase().replace(/\s+/g, '_')}.json`, 'application/json');
  };

  const handleDownloadPosixScript = () => {
    const script = generateMultiDeviceShellScript(currentConfig);
    downloadBlob(script, `kiosk_provision_${Date.now()}.sh`, 'text/x-shellscript');
  };

  const handleApplyDirectViaAdb = async () => {
    setIsApplying(true);
    const cmd = `dpm set-device-owner ${deviceOwnerComponent} && settings put global status_bar_disabled ${disableStatusBar ? '1' : '0'}`;
    const res = await executeLiveAdbShell(cmd);
    setIsApplying(false);

    if (!res.ok) {
      const errMsg = `[HARDWARE REQUIRED] ${res.error || 'Connect an authorized ADB device via WebUSB or Host Bridge (127.0.0.1:8765) to apply DPC policy.'}`;
      setAppliedFeedback({ ok: false, msg: errMsg });
      onLogTelemetry?.('warn', errMsg, cmd);
      return;
    }

    const okMsg = `[${res.transport}] DPC Kiosk Policy committed (${res.latencyMs}ms): ${kioskApp}`;
    setAppliedFeedback({ ok: true, msg: okMsg });
    onLogTelemetry?.('success', `Committed DPC Kiosk Policy: ${kioskApp}`, cmd);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200 overflow-y-auto">
      <div className="w-full max-w-4xl rounded-3xl p-6 sm:p-8 border border-slate-200 bg-white text-slate-900 shadow-2xl my-8 space-y-6">

        {/* Modal Header */}
        <div className="flex items-start justify-between pb-4 border-b border-slate-200">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-50 text-purple-700 text-xs font-semibold mb-2 border border-purple-200">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Android Enterprise DPC &amp; Kiosk Suite</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Kiosk Policy Builder &amp; Zero-Touch QR Studio
            </h2>
            <p className="text-xs sm:text-sm mt-1 max-w-2xl text-slate-600">
              Create lockdown kiosk profiles and camera-scannable QR codes conforming to the official Google Android Enterprise Zero-Touch enrollment specification.
            </p>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Two-Column Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">

          {/* Left Column */}
          <div className="lg:col-span-7 space-y-5">

            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900">LockTask Kiosk Mode</h4>
                <p className="text-xs text-slate-600">Pin single application and suppress home/recents navigation</p>
              </div>
              <input
                type="checkbox"
                checked={isKioskActive}
                onChange={(e) => setIsKioskActive(e.target.checked)}
                className="w-5 h-5 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
              />
            </div>

            <div>
              <label className="text-xs font-semibold block mb-1 text-slate-700">Kiosk Target Package (Single App)</label>
              <input
                type="text"
                value={kioskApp}
                onChange={(e) => setKioskApp(e.target.value)}
                placeholder="com.powerstage.kiosk"
                className="w-full px-3.5 py-2 rounded-xl text-xs font-mono border border-slate-300 bg-white text-slate-900"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold block text-slate-700">Whitelisted LockTask Packages</label>
              <div className="flex flex-wrap gap-1.5">
                {lockTaskPackages.map((pkg) => (
                  <span
                    key={pkg}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-50 text-purple-700 border border-purple-200 text-xs font-mono"
                  >
                    <span>{pkg}</span>
                    <button
                      onClick={() => handleRemoveLockTaskPackage(pkg)}
                      className="hover:text-rose-600 font-bold ml-1 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newPackageInput}
                  onChange={(e) => setNewPackageInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddLockTaskPackage()}
                  placeholder="Add package (e.g. com.example.pos)..."
                  className="flex-1 px-3 py-1.5 rounded-xl text-xs font-mono border border-slate-300 bg-white text-slate-900"
                />
                <button
                  onClick={handleAddLockTaskPackage}
                  className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-semibold cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <span className="text-xs font-semibold text-slate-600 block">Security Policies:</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl border border-slate-200 bg-slate-50">
                  <input
                    type="checkbox"
                    checked={disableStatusBar}
                    onChange={(e) => setDisableStatusBar(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600"
                  />
                  <span>Disable Status Bar Expansion</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl border border-slate-200 bg-slate-50">
                  <input
                    type="checkbox"
                    checked={disableKeyguard}
                    onChange={(e) => setDisableKeyguard(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600"
                  />
                  <span>Dismiss Lock Screen / Keyguard</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl border border-slate-200 bg-slate-50">
                  <input
                    type="checkbox"
                    checked={blockUsbStorage}
                    onChange={(e) => setBlockUsbStorage(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600"
                  />
                  <span>Restrict USB Data / Mass Storage</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl border border-slate-200 bg-slate-50">
                  <input
                    type="checkbox"
                    checked={blockOverlayWindows}
                    onChange={(e) => setBlockOverlayWindows(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600"
                  />
                  <span>Anti-Tapjacking: Block Overlay Windows</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl border border-slate-200 bg-slate-50">
                  <input
                    type="checkbox"
                    checked={disableUnknownSources}
                    onChange={(e) => setDisableUnknownSources(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600"
                  />
                  <span>Block Sideloading (Unknown Sources)</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer p-2 rounded-xl border border-slate-200 bg-slate-50">
                  <input
                    type="checkbox"
                    checked={disableAdbOnExit}
                    onChange={(e) => setDisableAdbOnExit(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600"
                  />
                  <span>Revoke ADB Debugging on Exit</span>
                </label>
              </div>
            </div>

            <div className="pt-2">
              <button
                onClick={handleApplyDirectViaAdb}
                disabled={isApplying}
                className="w-full py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white font-bold text-xs shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Zap className="w-4 h-4" />
                <span>{isApplying ? 'Dispatching Policy...' : 'Dispatch Kiosk Policy to Device (Live ADB)'}</span>
              </button>
              {appliedFeedback && (
                <div className={`mt-2 p-2.5 rounded-xl border text-xs font-mono text-center ${
                  appliedFeedback.ok
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}>
                  {appliedFeedback.msg}
                </div>
              )}
            </div>

          </div>

          {/* Right Column: Scannable Vector QR Code */}
          <div className="lg:col-span-5 p-6 rounded-3xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-center space-y-4">
            <div>
              <div className="inline-flex items-center gap-1 text-xs font-bold text-purple-700 mb-1">
                <QrCode className="w-4 h-4" />
                <span>Zero-Touch Camera QR Code</span>
              </div>
              <h4 className="text-sm font-bold text-slate-900">Scan at Android Welcome Screen</h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Tap 6 times anywhere on the factory-reset OOBE screen to launch camera scanner.
              </p>
            </div>

            <div
              className="p-3 bg-white rounded-2xl border border-slate-200 shadow-sm"
              dangerouslySetInnerHTML={{ __html: qrSvgXml }}
            />

            <div className="w-full space-y-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDownloadQrSvg}
                  className="flex-1 py-1.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download QR (.svg)</span>
                </button>
                <button
                  onClick={handleCopyJson}
                  className="p-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs cursor-pointer"
                  title="Copy Android Enterprise JSON payload"
                >
                  {copiedPayload ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleDownloadMdmJson}
                  className="flex-1 py-1.5 px-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 text-[11px] font-mono transition-colors cursor-pointer"
                >
                  Export .json (MDM)
                </button>
                <button
                  onClick={handleDownloadPosixScript}
                  className="flex-1 py-1.5 px-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-mono transition-colors cursor-pointer"
                >
                  Export .sh (POSIX)
                </button>
              </div>
            </div>

          </div>

        </div>

      </div>
    </div>
  );
};
