import React, { useState } from 'react';
import { 
  Download, 
  Smartphone, 
  CheckCircle2, 
  ShieldCheck, 
  ExternalLink, 
  X, 
  Layers, 
  Info, 
  Sparkles,
  ArrowRight,
  HardDrive
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onOpenZeroTouch?: () => void;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ 
  onOpenZeroTouch,
  className = '' 
}) => {
  const { isInstallable, isInstalled, isAndroid, isIos, isStandalone, platformName, promptInstall } = usePWAInstall();
  const [showInfoModal, setShowInfoModal] = useState(false);

  // Suppress button when already running in standalone installed PWA mode
  if (isStandalone) {
    return null;
  }

  // Only show in header when browser supports native prompt, or on iOS/Android mobile
  if (!isInstallable && !isIos && !isAndroid) {
    return null;
  }

  const handleInstallClick = async () => {
    const success = await promptInstall();
    if (!success) {
      setShowInfoModal(true);
    }
  };

  return (
    <>
      <div className={`flex items-center gap-2 ${className}`}>
        <button
          type="button"
          onClick={handleInstallClick}
          className="min-h-[36px] flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
          title={isInstallable ? 'Install PowerStage Pro directly onto this device' : 'View Install App steps for this device'}
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isInstallable ? 'Install App' : isIos ? 'Install on iOS' : 'Install App'}</span>
        </button>
      </div>

      {/* WebAPK Architecture & Install Guide Modal */}
      {showInfoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-600 dark:text-blue-400">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    Android WebAPK &amp; PWA Architecture
                    <span className="px-2 py-0.5 text-[10px] font-mono bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded">
                      Native APK Minting
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Why install as a WebAPK and how to deploy standalone APKs
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowInfoModal(false)}
                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Body */}
            <div className="p-6 overflow-y-auto space-y-6 text-sm text-slate-700 dark:text-slate-300">
              {/* Core Concept Banner */}
              <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/60 space-y-2">
                <div className="flex items-center gap-2 text-blue-800 dark:text-blue-300 font-semibold text-sm">
                  <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>How WebAPK Works on Android</span>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  When you install this app on Android through Chrome, Samsung Internet, or Chromium, Android does <strong className="text-slate-900 dark:text-slate-100">not</strong> just create a browser shortcut. Instead, Google’s WebAPK service packages the app into a <strong className="text-blue-700 dark:text-blue-400">genuine signed Android .apk package</strong> (e.g. <code className="text-emerald-700 dark:text-emerald-400 font-mono">org.chromium.webapk.*</code>) and installs it into the Android OS package manager.
                </p>
              </div>

              {/* Comparison Matrix */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-blue-400">
                    <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>Android WebAPK (PWA)</span>
                  </div>
                  <ul className="text-xs space-y-1.5 text-slate-600 dark:text-slate-400">
                    <li className="flex items-start gap-1.5">
                      <span className="text-blue-600 dark:text-blue-400 font-bold">•</span>
                      <span>Real native Android application entry in Settings &gt; Apps</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="text-blue-600 dark:text-blue-400 font-bold">•</span>
                      <span>Supports hardware WebUSB, notifications, full screen window</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="text-blue-600 dark:text-blue-400 font-bold">•</span>
                      <span>Auto-updates instantaneously without downloading new APK files</span>
                    </li>
                  </ul>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <HardDrive className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Direct APK in Zero-Touch</span>
                  </div>
                  <ul className="text-xs space-y-1.5 text-slate-600 dark:text-slate-400">
                    <li className="flex items-start gap-1.5">
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold">•</span>
                      <span>Zero-Touch / QR auto-downloads standalone DPC APK on boot</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold">•</span>
                      <span>Direct HTTPS APK link with SHA-256 signature checksum</span>
                    </li>
                    <li className="flex items-start gap-1.5">
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold">•</span>
                      <span>No Google Play Store account or manual 3rd party installer needed</span>
                    </li>
                  </ul>
                </div>
              </div>

              {/* How to install on your device */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Installation Steps for Your Device ({platformName})</span>
                </h4>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  {isAndroid ? (
                    <div className="space-y-2.5">
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        To install cleanly on Android Chrome:
                      </p>
                      <ol className="text-xs space-y-1.5 text-slate-600 dark:text-slate-400 list-decimal list-inside">
                        <li>Open the <strong className="text-slate-900 dark:text-slate-100">Shared App URL</strong> directly in a standalone Chrome tab (not inside an embedded preview iframe or Incognito tab).</li>
                        <li>Tap Chrome menu (<span className="text-slate-900 dark:text-slate-100 font-mono">⋮</span>) → <strong className="text-slate-900 dark:text-slate-100">Add to Home screen</strong> → <strong className="text-slate-900 dark:text-slate-100">Install</strong>.</li>
                        <li>If Chrome previously showed <em>&ldquo;problem installing the app&rdquo;</em> or hid the Install option: tap the lock/tune icon in Chrome’s address bar → <strong className="text-slate-900 dark:text-slate-100">Cookies and site data</strong> → <strong className="text-slate-900 dark:text-slate-100">Delete data</strong>, reload the page once, and retry.</li>
                      </ol>
                    </div>
                  ) : isIos ? (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        To install on iPhone or iPad:
                      </p>
                      <ol className="text-xs space-y-1.5 text-slate-600 dark:text-slate-400 list-decimal list-inside">
                        <li>Tap the Safari <strong className="text-slate-900 dark:text-slate-100">Share</strong> button (box with upward arrow).</li>
                        <li>Scroll down and tap <strong className="text-slate-900 dark:text-slate-100">&quot;Add to Home Screen&quot;</strong>.</li>
                        <li>Confirm the name and tap <strong className="text-blue-700 dark:text-blue-400">Add</strong>.</li>
                      </ol>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        Running on desktop browser:
                      </p>
                      <ol className="text-xs space-y-1.5 text-slate-600 dark:text-slate-400 list-decimal list-inside">
                        <li>Click the <strong className="text-blue-700 dark:text-blue-400">Install</strong> icon in the address bar (or Chrome menu &gt; &quot;Install PowerStage Pro&quot;).</li>
                        <li>To test on an Android phone, open this URL directly in Chrome on Android to trigger the WebAPK installer.</li>
                      </ol>
                    </div>
                  )}
                </div>
              </div>

              {/* Zero Touch Link Callout */}
              {onOpenZeroTouch && (
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 flex items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                      Need Direct APK Download in Zero-Touch / QR Enrolment?
                    </div>
                    <p className="text-xs text-emerald-700 dark:text-emerald-400">
                      Configure direct HTTPS APK downloads with SHA-256 checksums in the ZeroTouch tab.
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setShowInfoModal(false);
                      onOpenZeroTouch();
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Configure Payload</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                PWA Manifest + WebAPK Engine v2.4
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowInfoModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  Close
                </button>
                {!isInstalled && (
                  <button
                    onClick={() => {
                      promptInstall();
                      setShowInfoModal(false);
                    }}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Install Now</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
