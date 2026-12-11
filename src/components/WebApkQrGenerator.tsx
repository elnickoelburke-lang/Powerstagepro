import React, { useState, useEffect, useMemo } from 'react';
import QRCode from 'qrcode';
import { 
  Download, 
  Copy, 
  Check, 
  QrCode as QrIcon, 
  RefreshCw, 
  ZoomIn, 
  Sparkles, 
  Smartphone, 
  Wifi, 
  Layers, 
  Printer, 
  CheckCircle2, 
  ExternalLink,
  ShieldCheck,
  Zap,
  Info,
  AlertTriangle
} from 'lucide-react';
import { OEMProfile } from '../types';

interface WebApkQrGeneratorProps {
  selectedProfile: OEMProfile;
  wifiSsid: string;
  wifiPassword: string;
  appHostUrl?: string;
  className?: string;
}

export const WebApkQrGenerator: React.FC<WebApkQrGeneratorProps> = ({
  selectedProfile,
  wifiSsid,
  wifiPassword,
  appHostUrl,
  className = '',
}) => {
  const origin = appHostUrl || (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.app');
  
  // Format mode: 
  // 1. 'web_url' = Direct Web Link (Recognized by Google Lens, Bixby Vision & Standard Camera)
  // 2. 'managed_provisioning' = Android Enterprise 6-tap out-of-box setup wizard payload
  // 3. 'wifi_setup' = Standard Wi-Fi Network Barcode (for Wi-Fi QR Scanners)
  // 4. 'direct_intent' = Direct Chrome WebAPK auto-install Intent
  // 5. 'compact_json' = Lightweight JSON payload for fast optical scan
  const [formatMode, setFormatMode] = useState<'web_url' | 'managed_provisioning' | 'wifi_setup' | 'direct_intent' | 'compact_json'>('web_url');
  const [includeWifi, setIncludeWifi] = useState<boolean>(true);
  const [autoExitWizard, setAutoExitWizard] = useState<boolean>(true);
  const [errorCorrection, setErrorCorrection] = useState<'L' | 'M' | 'Q' | 'H'>('M');
  const [qrSize, setQrSize] = useState<number>(260);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);

  // Build the active payload string dynamically
  const payloadString = useMemo(() => {
    if (formatMode === 'web_url') {
      // Direct Web URL that Google Lens, Bixby Vision, and any standard camera will instantly recognize and open
      return origin;
    }

    if (formatMode === 'wifi_setup') {
      // Standard Android Wi-Fi QR code specification: WIFI:T:WPA;S:MySSID;P:MyPassword;;
      return `WIFI:T:WPA;S:${wifiSsid};P:${wifiPassword};;`;
    }

    if (formatMode === 'managed_provisioning') {
      const payload: Record<string, unknown> = {
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": "org.chromium.webapk.powerstage/org.chromium.webapk.powerstage.DeviceAdminReceiver",
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU",
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": `${origin}/downloads/powerstage-webapk-release.apk`,
        "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
        "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
        "android.app.extra.PROVISIONING_SKIP_USER_SETUP": true,
        ...(includeWifi ? {
          "android.app.extra.PROVISIONING_WIFI_SSID": wifiSsid,
          "android.app.extra.PROVISIONING_WIFI_PASSWORD": wifiPassword,
          "android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE": "WPA"
        } : {}),
        "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
          "webapk_url": origin,
          "webapk_manifest_url": `${origin}/manifest.webmanifest`,
          "webapk_auto_mint": true,
          "auto_exit_setup_wizard": autoExitWizard,
          "target_oem_package": selectedProfile.setupPackage,
          "device_provisioned_flag": 1,
          "user_setup_complete_flag": 1,
          "post_install_action": "android.intent.action.MAIN",
          "post_install_category": "android.intent.category.HOME"
        }
      };
      return JSON.stringify(payload, null, 2);
    }

    if (formatMode === 'direct_intent') {
      const cleanHost = origin.replace(/^https?:\/\//, '');
      return `intent://${cleanHost}#Intent;scheme=https;package=com.android.chrome;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(origin)};B.org.chromium.chrome.browser.webapps.auto_install=true;end`;
    }

    // compact_json
    return JSON.stringify({
      "action": "INSTALL_WEBAPK",
      "app": "PowerStage Pro",
      "url": origin,
      "manifest": `${origin}/manifest.webmanifest`,
      "target_oem": selectedProfile.setupPackage,
      "exit_wizard": autoExitWizard,
      ...(includeWifi ? { "wifi": wifiSsid, "pass": wifiPassword } : {})
    }, null, 2);
  }, [formatMode, origin, includeWifi, wifiSsid, wifiPassword, autoExitWizard, selectedProfile.setupPackage]);

  // Generate QR Code data URL whenever payload or settings change
  useEffect(() => {
    let isMounted = true;
    setIsGenerating(true);

    QRCode.toDataURL(payloadString, {
      width: qrSize * 2,
      margin: 2,
      errorCorrectionLevel: errorCorrection,
      color: {
        dark: '#020617',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (isMounted) {
          setQrDataUrl(url);
          setIsGenerating(false);
        }
      })
      .catch((err) => {
        console.error('Failed to generate WebAPK QR Code:', err);
        if (isMounted) setIsGenerating(false);
      });

    return () => {
      isMounted = false;
    };
  }, [payloadString, errorCorrection, qrSize]);

  // Download high-resolution PNG
  const handleDownloadPng = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `webapk_provisioning_qr_${selectedProfile.manufacturer.toLowerCase()}_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setCopiedKey('download_png');
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Export clean vector SVG using Blob
  const handleDownloadSvg = async () => {
    try {
      const svgString = await QRCode.toString(payloadString, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: errorCorrection,
        color: {
          dark: '#020617',
          light: '#ffffff',
        },
      });

      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `webapk_provisioning_qr_${selectedProfile.manufacturer.toLowerCase()}.svg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setCopiedKey('download_svg');
      setTimeout(() => setCopiedKey(null), 2000);
    } catch (err) {
      console.error('Failed to export SVG QR code:', err);
    }
  };

  // Print warehouse/technician staging sheet (iframe-sandbox safe, avoids blocked window.open popups)
  const handlePrintCard = () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>PowerStage Pro WebAPK Rapid Provisioning QR - ${selectedProfile.name}</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace; margin: 40px; color: #111; text-align: center; }
            .card { max-width: 500px; margin: 0 auto; border: 2px solid #000; padding: 24px; border-radius: 12px; }
            h1 { font-size: 20px; margin-bottom: 4px; }
            p { font-size: 13px; color: #444; margin: 4px 0 16px 0; }
            img { width: 300px; height: 300px; margin: 12px 0; }
            .instructions { text-align: left; font-size: 12px; line-height: 1.5; background: #f4f4f4; padding: 12px; border-radius: 8px; }
            .meta { font-size: 11px; color: #666; margin-top: 12px; font-family: monospace; }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>PowerStage Pro WebAPK Rapid Provisioning</h1>
            <p>Target Device: <strong>${selectedProfile.name}</strong> (${selectedProfile.setupPackage})</p>
            <img src="${qrDataUrl}" alt="Provisioning QR Code" />
            <div class="instructions">
              <strong>How to scan on fresh Android phone:</strong><br>
              1. Power on device to Welcome ("Hi there") screen.<br>
              2. Tap 6 times on blank space on the screen.<br>
              3. Scan this QR code when the camera opens.<br>
              4. Device auto-connects to Wi-Fi, installs WebAPK, and dismisses Setup Wizard!
            </div>
            <div class="meta">
              Mode: ${formatMode} | Wi-Fi: ${includeWifi ? wifiSsid : 'Manual'} | Host: ${origin}
            </div>
          </div>
        </body>
      </html>
    `;

    const downloadFallback = () => {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `webapk_provisioning_sheet_${selectedProfile.manufacturer.toLowerCase()}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };

    try {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.setAttribute('aria-hidden', 'true');
      document.body.appendChild(iframe);

      const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!frameDoc || !iframe.contentWindow) {
        iframe.remove();
        downloadFallback();
        return;
      }

      frameDoc.open();
      frameDoc.write(html);
      frameDoc.close();

      const cleanup = () => {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1000);
      };

      iframe.contentWindow.onafterprint = cleanup;
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          downloadFallback();
        } finally {
          setTimeout(cleanup, 30000);
        }
      }, 150);
    } catch {
      downloadFallback();
    }
  };

  const handleCopyPayload = () => {
    navigator.clipboard.writeText(payloadString);
    setCopiedKey('payload');
    setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div className={`p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-5 ${className}`}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
            <QrIcon className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              WebAPK Rapid Provisioning QR Code Generator
              <span className="px-2 py-0.5 text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-semibold">
                6-Tap Scanner
              </span>
            </h3>
            <p className="text-xs text-slate-600">
              Encodes WebAPK instructions &amp; Wi-Fi credentials into an optical barcode for instant setup wizard staging exit.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Live Scannable Optical QR Code Container */}
        <div className="lg:col-span-5 flex flex-col items-center">
          <div className="relative group p-4 bg-white rounded-2xl shadow-sm flex items-center justify-center border-2 border-slate-200">
            {isGenerating ? (
              <div
                style={{ width: qrSize, height: qrSize }}
                className="flex flex-col items-center justify-center bg-slate-50 text-slate-500 rounded-lg text-xs"
              >
                <RefreshCw className="w-6 h-6 animate-spin text-emerald-600 mb-2" />
                <span>Generating scannable QR...</span>
              </div>
            ) : qrDataUrl ? (
              <div className="relative">
                <img
                  src={qrDataUrl}
                  alt="WebAPK Provisioning QR Code"
                  style={{ width: qrSize, height: qrSize }}
                  className="rounded-lg object-contain block transition-transform group-hover:scale-[1.01]"
                />
                <button
                  onClick={() => setIsZoomed(true)}
                  className="absolute bottom-2 right-2 p-1.5 rounded-md bg-white/90 hover:bg-white text-slate-800 border border-slate-200 shadow-sm transition-opacity opacity-0 group-hover:opacity-100 cursor-pointer"
                  title="Enlarge QR Code"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div
                style={{ width: qrSize, height: qrSize }}
                className="flex items-center justify-center text-xs text-slate-500"
              >
                Error rendering QR code
              </div>
            )}
          </div>

          {/* Optical Scan Target Pill */}
          <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-600 font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
            <span>Optical 6-Tap Target Ready</span>
            <span aria-hidden="true">·</span>
            <span>{payloadString.length} bytes</span>
          </div>

          {/* Quick Download Buttons */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={handleDownloadPng}
              disabled={!qrDataUrl}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{copiedKey === 'download_png' ? 'Saved PNG' : 'Download PNG'}</span>
            </button>

            <button
              onClick={handleDownloadSvg}
              disabled={!qrDataUrl}
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
              title="Download vector SVG for label printing"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{copiedKey === 'download_svg' ? 'Saved SVG' : 'Export SVG'}</span>
            </button>

            <button
              onClick={handlePrintCard}
              disabled={!qrDataUrl}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
              title="Print staging instruction sheet"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600" />
              <span>Print Sheet</span>
            </button>
          </div>
        </div>

        {/* Right Column: WebAPK QR Settings & Instructions */}
        <div className="lg:col-span-7 space-y-4">
          {/* Format Mode Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-800 block">
                QR Code Format &amp; Scanner Type
              </label>
              <span className="text-[10px] text-blue-700 font-mono font-medium">
                Select your scanner
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setFormatMode('web_url')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  formatMode === 'web_url'
                    ? 'bg-blue-50 border-blue-500 text-slate-900 ring-1 ring-blue-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-blue-700 flex items-center justify-between">
                  <span>Google Lens &amp; Camera</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-blue-200 font-mono text-blue-700">Web Link</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Works with Google Lens, Bixby Vision, Samsung Camera, and Chrome. Pops up instant link!
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFormatMode('managed_provisioning')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  formatMode === 'managed_provisioning'
                    ? 'bg-emerald-50 border-emerald-500 text-slate-900 ring-1 ring-emerald-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-emerald-700 flex items-center justify-between">
                  <span>6-Tap Enterprise OOBE</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-emerald-200 font-mono text-emerald-700">AOSP</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Requires 6 taps on Welcome screen of unmanaged reset device. (FRP blocks this mode).
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFormatMode('wifi_setup')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  formatMode === 'wifi_setup'
                    ? 'bg-indigo-50 border-indigo-500 text-slate-900 ring-1 ring-indigo-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-indigo-700 flex items-center justify-between">
                  <span>Wi-Fi QR Scanner</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-indigo-200 font-mono text-indigo-700">WIFI:</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Standard Wi-Fi barcode format recognized by Android Settings &amp; Quick Toggle scanners.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFormatMode('direct_intent')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  formatMode === 'direct_intent'
                    ? 'bg-purple-50 border-purple-500 text-slate-900 ring-1 ring-purple-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-purple-700 flex items-center justify-between">
                  <span>Chrome Intent URI</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-purple-200 font-mono text-purple-700">Intent</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Direct intent to trigger Chrome browser package launch.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFormatMode('compact_json')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  formatMode === 'compact_json'
                    ? 'bg-amber-50 border-amber-500 text-slate-900 ring-1 ring-amber-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-amber-800 flex items-center justify-between">
                  <span>Compact JSON</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-amber-200 font-mono text-amber-700">Fast</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Low-density payload for small screens and technician test tools.
                </div>
              </button>
            </div>
          </div>

          {/* Configuration Toggles */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
            <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-600" />
              <span>Rapid Provisioning Directives</span>
            </h4>

            <div className="space-y-2 text-slate-700">
              <label className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer">
                <span className="flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-blue-600" />
                  <span>Embed Wi-Fi Credentials (<code className="text-slate-900 font-mono">{wifiSsid}</code>)</span>
                </span>
                <input
                  type="checkbox"
                  checked={includeWifi}
                  onChange={(e) => setIncludeWifi(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 w-4 h-4 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-slate-200 cursor-pointer">
                <span className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Auto-Terminate Wizard (<code className="text-blue-700 font-mono">{selectedProfile.setupPackage}</code>)</span>
                </span>
                <input
                  type="checkbox"
                  checked={autoExitWizard}
                  onChange={(e) => setAutoExitWizard(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 w-4 h-4 cursor-pointer"
                />
              </label>
            </div>

            {/* Error Correction & Size Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 text-[11px]">
              <div className="flex items-center gap-2">
                <span className="text-slate-600">Error Correction:</span>
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                  {(['L', 'M', 'Q', 'H'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setErrorCorrection(lvl)}
                      className={`px-2 py-0.5 rounded transition-colors cursor-pointer font-mono ${
                        errorCorrection === lvl ? 'bg-emerald-600 text-white font-bold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-slate-600">QR Size:</span>
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                  {[220, 260, 300].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setQrSize(sz)}
                      className={`px-2 py-0.5 rounded transition-colors cursor-pointer font-mono ${
                        qrSize === sz ? 'bg-blue-600 text-white font-bold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {sz === 220 ? 'S' : sz === 260 ? 'M' : 'L'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Payload Preview with Copy */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-mono text-[11px]">
                Payload Data ({formatMode === 'web_url' ? 'Direct Web URL' : formatMode === 'wifi_setup' ? 'Wi-Fi Barcode' : formatMode === 'managed_provisioning' ? 'Enterprise JSON' : formatMode === 'direct_intent' ? 'Intent URI' : 'Compact JSON'}):
              </span>
              <button
                type="button"
                onClick={handleCopyPayload}
                className="text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer font-medium text-[11px]"
              >
                {copiedKey === 'payload' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedKey === 'payload' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="p-2.5 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-36 leading-relaxed">
              <code>{payloadString}</code>
            </pre>
          </div>

          {/* Scanner Compatibility & Troubleshooting Card */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Info className="w-4 h-4 text-blue-600" />
              <span>Why Is My Phone Scanner Rejecting or Ignoring the QR Code?</span>
            </h4>
            
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px] leading-relaxed">
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-blue-700 flex items-center gap-1 mb-1">
                  <span>Google Lens &amp; Bixby Vision</span>
                </div>
                <p className="text-slate-600">
                  Google Lens and Bixby only open standard web URLs (<code className="text-blue-700">https://</code>). If set to Enterprise JSON or Intent, they display raw unclickable text. <strong className="text-slate-900">Select &quot;Google Lens &amp; Camera&quot; mode above</strong> to scan directly into Chrome.
                </p>
              </div>

              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-indigo-700 flex items-center gap-1 mb-1">
                  <span>Android Wi-Fi QR Scanner</span>
                </div>
                <p className="text-slate-600">
                  Wi-Fi scanners in Android Quick Settings exclusively parse <code className="text-indigo-700 font-mono">WIFI:S:...</code> barcodes to join a router. They cannot execute provisioning JSON. <strong className="text-slate-900">Select &quot;Wi-Fi QR Scanner&quot; mode</strong> to connect.
                </p>
              </div>

              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="font-semibold text-amber-700 flex items-center gap-1 mb-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>Enterprise 6-Tap Scanner &amp; FRP</span>
                </div>
                <p className="text-slate-600">
                  Android’s 6-tap provisioning scanner is built into the initial OOBE Welcome screen. If a device has <strong className="text-amber-800">Factory Reset Protection (FRP)</strong> active, Android OS blocks enterprise enrollment QR codes by design until the Google account is unlocked.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Enlarged Modal */}
      {isZoomed && qrDataUrl && (
        <div
          onClick={() => setIsZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 cursor-zoom-out animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 p-8 rounded-3xl shadow-2xl flex flex-col items-center max-w-md text-center"
          >
            <h4 className="text-base font-bold text-slate-900 mb-1">
              WebAPK Rapid Provisioning Optical QR
            </h4>
            <p className="text-xs text-slate-600 mb-4">
              Tap 6 times on blank space on the Android Welcome Screen to scan
            </p>
            <div className="p-3 bg-white border-2 border-slate-200 rounded-2xl shadow-inner">
              <img
                src={qrDataUrl}
                alt="Enlarged WebAPK QR Code"
                className="w-72 h-72 sm:w-80 sm:h-80 object-contain"
              />
            </div>
            <div className="mt-4 flex items-center gap-2">
              <button
                onClick={handleDownloadPng}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Download PNG
              </button>
              <button
                onClick={() => setIsZoomed(false)}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
