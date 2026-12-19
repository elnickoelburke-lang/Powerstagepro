/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  Copy,
  Check,
  ExternalLink,
  Download,
  Smartphone,
  QrCode,
  Link2,
  ArrowRight,
  CheckCircle2,
  Share,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useNotifications } from '../contexts/NotificationContext';
import { buildIpadMobileConfigProfile } from '../utils/appleUsbmuxdProtocol';
import { downloadBlob } from '../utils/stagingRecipeExporter';

interface WebApkLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenZeroTouch?: () => void;
}

export const WebApkLinkModal: React.FC<WebApkLinkModalProps> = ({
  isOpen,
  onClose,
  onOpenZeroTouch,
}) => {
  const { isInstallable, isInstalled, isStandalone, isIos, platformName, promptInstall } = usePWAInstall();
  const { notify } = useNotifications();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);

  const origin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'https://powerstage.app';
  }, []);

  const manifestUrl = `${origin}/manifest.webmanifest`;
  const cleanHost = origin.replace(/^https?:\/\//, '');
  const chromeIntentUrl = `intent://${cleanHost}#Intent;scheme=https;package=com.android.chrome;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(origin)};end`;

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    QRCode.toDataURL(origin, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [isOpen, origin]);

  if (!isOpen) return null;

  const copyValue = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      notify({
        type: 'success',
        title: `${label} copied`,
        message: text,
        category: 'WebAPK',
        durationMs: 3000,
      });
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      notify({
        type: 'warning',
        title: 'Clipboard blocked',
        message: `Select and copy manually: ${text}`,
        category: 'WebAPK',
      });
    }
  };

  const handleInstallWebApk = async () => {
    const accepted = await promptInstall();
    if (accepted) {
      const msg = 'WebAPK installation started via browser prompt.';
      setInstallFeedback(msg);
      notify({
        type: 'success',
        title: 'WebAPK install accepted',
        message: msg,
        category: 'WebAPK',
      });
      return;
    }

    if (isIos) {
      const msg = 'On iPad/iPhone Safari: tap Share -> Add to Home Screen, or download the WebClip .mobileconfig below.';
      setInstallFeedback(msg);
      notify({
        type: 'info',
        title: 'iPad / iOS Install Guide',
        message: msg,
        category: 'WebAPK',
      });
      return;
    }

    const msg = isInstallable
      ? 'Use Chrome menu (⋮) -> Install app, or scan the QR code on your Android device.'
      : 'Open this URL on Android Chrome (⋮ -> Install app) or click the address bar Install icon on desktop.';
    setInstallFeedback(msg);
    notify({
      type: 'info',
      title: 'WebAPK Link Ready',
      message: msg,
      category: 'WebAPK',
    });
  };

  const handleDownloadIosWebClip = () => {
    const xml = buildIpadMobileConfigProfile({
      profileName: 'PowerStage Pro App Shortcut',
      orgName: 'PowerStage Pro',
      webClipLabel: 'PowerStage',
      webClipUrl: origin,
    });
    downloadBlob(xml, 'PowerStage_Pro_WebClip.mobileconfig', 'application/x-apple-aspen-config');
    notify({
      type: 'success',
      title: 'Downloaded iPad WebClip profile',
      message: 'AirDrop or open PowerStage_Pro_WebClip.mobileconfig on your iPad -> Settings -> VPN & Device Management.',
      category: 'iOS Staging',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
              <Link2 className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                WebAPK Link &amp; Instant Install
              </h2>
              <p className="text-xs text-slate-500">
                Direct PWA / WebAPK URL, scannable QR, Chrome Intent, and iPad WebClip ({platformName})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close WebAPK modal"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Primary Copyable Links */}
          <div className="space-y-3">
            <div className="p-3.5 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-blue-900 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                  <span>Live WebAPK App Link (Open in Android Chrome or iPad Safari)</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyValue(origin, 'origin', 'WebAPK URL')}
                    className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'origin' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'origin' ? 'Copied' : 'Copy Link'}</span>
                  </button>
                  <a
                    href={origin}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2 py-1 rounded-lg bg-white border border-blue-200 text-blue-700 hover:bg-blue-50 font-semibold flex items-center gap-1"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open</span>
                  </a>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-blue-200 font-mono text-xs text-slate-900 break-all select-all">
                {origin}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Web App Manifest</span>
                  <button
                    type="button"
                    onClick={() => void copyValue(manifestUrl, 'manifest', 'Manifest URL')}
                    className="text-blue-600 hover:text-blue-700 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'manifest' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'manifest' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div className="font-mono text-[11px] text-slate-600 break-all select-all">
                  {manifestUrl}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Android Chrome Intent Link</span>
                  <button
                    type="button"
                    onClick={() => void copyValue(chromeIntentUrl, 'intent', 'Chrome Intent URI')}
                    className="text-blue-600 hover:text-blue-700 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'intent' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'intent' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div className="font-mono text-[11px] text-slate-600 truncate select-all" title={chromeIntentUrl}>
                  {chromeIntentUrl}
                </div>
              </div>
            </div>
          </div>

          {/* QR Code + Platform Install Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center p-4 rounded-xl bg-slate-50 border border-slate-200">
            <div className="sm:col-span-5 flex flex-col items-center">
              <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="Scan to open PowerStage Pro WebAPK link"
                    className="w-40 h-40 object-contain"
                  />
                ) : (
                  <div className="w-40 h-40 flex items-center justify-center text-slate-400">
                    <QrCode className="w-8 h-8" />
                  </div>
                )}
              </div>
              <span className="mt-2 text-[11px] font-medium text-slate-600 text-center">
                Scan with phone or iPad camera
              </span>
            </div>

            <div className="sm:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstallWebApk()}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  {isStandalone || isInstalled ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Installed as Standalone App</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Install App / Mint WebAPK</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadIosWebClip}
                  className="min-h-[38px] px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" />
                  <span>iPad WebClip (.mobileconfig)</span>
                </button>
              </div>

              {installFeedback && (
                <div className="p-2.5 rounded-lg bg-white border border-blue-200 text-blue-900 text-[11px]">
                  {installFeedback}
                </div>
              )}

              <div className="space-y-1.5 text-[11px] text-slate-600 leading-relaxed">
                <p>
                  <strong className="text-slate-900">Android:</strong> Open link in Chrome &rarr; tap menu (<code className="font-mono text-slate-900">⋮</code>) &rarr; <strong>Install app</strong> to mint a native WebAPK.
                </p>
                <p className="flex items-start gap-1">
                  <Share className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-slate-900">iPad / iPhone:</strong> Open link in Safari &rarr; tap <strong>Share</strong> &rarr; <strong>Add to Home Screen</strong>, or install the <code className="font-mono text-slate-900">.mobileconfig</code> WebClip directly.
                  </span>
                </p>
              </div>
            </div>
          </div>

          {/* Optional Native Android APK Add-On */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-900">
                Optional Add-On: Native Android APK Project (v2.0 Extended Hardware)
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Optional for Android staging devices needing native Wi-Fi mDNS, extended USB-OTG (ADB, Fastboot bulk, EDL/BROM/Odin, USB-Serial/HID), BLE &amp; NFC reader mode, LAN/Wake-on-LAN, battery/sensor/torch QC, Device Admin posture, and keep-alive sessions. Includes Kotlin source + GitHub Actions auto-build workflow.
              </p>
            </div>
            <a
              href="/api/native-apk/addon-project.zip"
              download="powerstage-pro-native-android-addon.zip"
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Add-On (.zip)</span>
            </a>
          </div>

          {onOpenZeroTouch && (
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-slate-200">
              <div>
                <div className="font-semibold text-slate-900">
                  Need 6-Tap Enterprise Provisioning JSON, Split-APK Builder or Custom APK Link?
                </div>
                <p className="text-[11px] text-slate-500">
                  Open the full Dynamic APK Link &amp; Zero-Touch QR Engine workspace tab.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenZeroTouch();
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <span>Open Zero-Touch</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
