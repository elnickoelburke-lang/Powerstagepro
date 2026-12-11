import React, { useState, useEffect, useMemo } from 'react';
import QRCode from 'qrcode';
import { 
  Download, 
  Copy, 
  Check, 
  QrCode as QrIcon, 
  RefreshCw, 
  ZoomIn, 
  Smartphone, 
  Wifi, 
  Layers, 
  Printer, 
  CheckCircle2, 
  ExternalLink,
  ShieldCheck,
  Zap,
  Info,
  AlertTriangle,
  Sliders,
  Settings2,
  ChevronDown
} from 'lucide-react';
import { OEMProfile, WizardExitTriggerConfig } from '../types';
import { OEM_PROFILES } from '../data/oemProfiles';

interface OemSetupWizardQrGeneratorProps {
  selectedProfile: OEMProfile;
  triggerConfig?: WizardExitTriggerConfig;
  wifiSsid?: string;
  wifiPassword?: string;
  onSelectProfile?: (profile: OEMProfile) => void;
  className?: string;
}

export const OemSetupWizardQrGenerator: React.FC<OemSetupWizardQrGeneratorProps> = ({
  selectedProfile,
  triggerConfig,
  wifiSsid: initialWifiSsid = 'Office_Provisioning_5G',
  wifiPassword: initialWifiPassword = 'SecurePass2026',
  onSelectProfile,
  className = '',
}) => {
  // Format Encoding Standard
  // 1. 'aosp_json' = Official AOSP Standard UTF-8 JSON (Parsed by com.android.managedprovisioning on Android 7.0+)
  // 2. 'aosp_properties' = AOSP Java Properties newline-delimited (Legacy AOSP / Rugged scanners)
  // 3. 'knox_kme' = Samsung Knox Mobile Enrollment optimized JSON
  const [encodingFormat, setEncodingFormat] = useState<'aosp_json' | 'aosp_properties' | 'knox_kme'>('aosp_json');

  // Wi-Fi Config
  const [includeWifi, setIncludeWifi] = useState<boolean>(true);
  const [wifiSsid, setWifiSsid] = useState<string>(initialWifiSsid);
  const [wifiPassword, setWifiPassword] = useState<string>(initialWifiPassword);
  const [wifiSecurity, setWifiSecurity] = useState<'WPA' | 'WEP' | 'NONE'>('WPA');
  const [wifiHidden, setWifiHidden] = useState<boolean>(false);

  // DPC Agent Configuration
  const [dpcType, setDpcType] = useState<'testdpc' | 'custom'>('testdpc');
  const [customComponent, setCustomComponent] = useState<string>('com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver');
  const [customDownloadUrl, setCustomDownloadUrl] = useState<string>('https://testdpc-latest-apk.appspot.com');
  const [customChecksum, setCustomChecksum] = useState<string>('gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=');

  // QR presentation state
  const [qrSize, setQrSize] = useState<number>(260);
  const [errorCorrection, setErrorCorrection] = useState<'L' | 'M' | 'Q' | 'H'>('M');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Active DPC settings
  const activeComponent = dpcType === 'testdpc'
    ? 'com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver'
    : customComponent.trim();

  const activeDownloadUrl = dpcType === 'testdpc'
    ? 'https://testdpc-latest-apk.appspot.com'
    : customDownloadUrl.trim();

  const activeChecksum = dpcType === 'testdpc'
    ? 'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w='
    : customChecksum.trim();

  // Convert settings injections to string representation
  const settingsInjectionStr = useMemo(() => {
    return selectedProfile.provisionSettings
      .map(s => `${s.namespace}.${s.key}=${s.value}`)
      .join(';');
  }, [selectedProfile.provisionSettings]);

  // Construct official Android Enterprise Provisioning object for com.android.managedprovisioning
  const aospJsonObject = useMemo(() => {
    const payload: Record<string, unknown> = {
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": activeComponent,
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": activeChecksum,
      "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": activeDownloadUrl,
      "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
      "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
      "android.app.extra.PROVISIONING_SKIP_USER_SETUP": true,
      ...(includeWifi ? {
        "android.app.extra.PROVISIONING_WIFI_SSID": wifiSsid,
        "android.app.extra.PROVISIONING_WIFI_PASSWORD": wifiPassword,
        "android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE": wifiSecurity,
        ...(wifiHidden ? { "android.app.extra.PROVISIONING_WIFI_HIDDEN": true } : {})
      } : {}),
      "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
        // Active OEM Configuration details directly encoded
        "oem_id": selectedProfile.id,
        "oem_name": selectedProfile.name,
        "oem_manufacturer": selectedProfile.manufacturer,
        "target_setup_package": selectedProfile.setupPackage,
        "secondary_packages": selectedProfile.secondaryPackages.join(','),
        "launcher_package": selectedProfile.launcherPackage,
        "settings_injections": settingsInjectionStr,
        "auto_exit_setup_wizard": true,
        "exit_trigger_mode": triggerConfig?.type || "startup_immediate",
        "exit_trigger_delay_seconds": triggerConfig?.intervalSeconds || 300,
        "exit_trigger_package": triggerConfig?.triggerAppPackage || "com.android.chrome",
        "skip_google_account": true,
        "skip_biometrics": true,
        "skip_carrier_setup": true
      }
    };
    return payload;
  }, [
    activeComponent,
    activeChecksum,
    activeDownloadUrl,
    includeWifi,
    wifiSsid,
    wifiPassword,
    wifiSecurity,
    wifiHidden,
    selectedProfile,
    settingsInjectionStr,
    triggerConfig
  ]);

  // Build the active payload string based on the chosen encoding standard
  const payloadString = useMemo(() => {
    if (encodingFormat === 'aosp_json') {
      return JSON.stringify(aospJsonObject, null, 2);
    }

    if (encodingFormat === 'aosp_properties') {
      // Official AOSP Java Properties format (MIME application/com.android.managedprovisioning)
      let lines = [
        `# Android Setup Wizard Provisioning Properties`,
        `# Target OEM: ${selectedProfile.name} (${selectedProfile.setupPackage})`,
        `android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME=${activeComponent}`,
        `android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM=${activeChecksum}`,
        `android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION=${activeDownloadUrl}`,
        `android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED=true`,
        `android.app.extra.PROVISIONING_SKIP_ENCRYPTION=true`,
        `android.app.extra.PROVISIONING_SKIP_USER_SETUP=true`,
      ];

      if (includeWifi) {
        lines.push(
          `android.app.extra.PROVISIONING_WIFI_SSID=${wifiSsid}`,
          `android.app.extra.PROVISIONING_WIFI_PASSWORD=${wifiPassword}`,
          `android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE=${wifiSecurity}`,
          ...(wifiHidden ? ['android.app.extra.PROVISIONING_WIFI_HIDDEN=true'] : [])
        );
      }

      // Encode OEM Extras as comma-separated key=value pairs
      const extras = [
        `oem_id=${selectedProfile.id}`,
        `target_setup_package=${selectedProfile.setupPackage}`,
        `launcher_package=${selectedProfile.launcherPackage}`,
        `auto_exit_setup_wizard=true`,
        `exit_trigger_mode=${triggerConfig?.type || 'startup_immediate'}`,
        `settings_injections=${settingsInjectionStr}`
      ].join(',');

      lines.push(`android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE=${extras}`);
      return lines.join('\n');
    }

    // Knox KME JSON
    return JSON.stringify({
      "profileName": `PowerStage_${selectedProfile.manufacturer}_SetupWizard`,
      "profileType": "DEVICE_OWNER",
      "dpcPackageName": activeComponent.split('/')[0],
      "dpcDownloadUrl": activeDownloadUrl,
      "customDpcChecksum": activeChecksum,
      "autoEnrollment": true,
      "skipSetupWizard": true,
      "leaveAllSystemApps": true,
      "qrBarcodeEnrollment": true,
      "oemConfiguration": {
        "manufacturer": selectedProfile.manufacturer,
        "targetSetupPackage": selectedProfile.setupPackage,
        "secondaryPackages": selectedProfile.secondaryPackages,
        "launcherPackage": selectedProfile.launcherPackage,
        "provisionSettings": selectedProfile.provisionSettings,
        "triggerMode": triggerConfig?.type || "startup_immediate"
      },
      ...(includeWifi ? {
        "networkConfig": {
          "ssid": wifiSsid,
          "security": wifiSecurity === 'WPA' ? 'WPA2_PSK' : wifiSecurity
        }
      } : {})
    }, null, 2);
  }, [
    encodingFormat, 
    aospJsonObject, 
    selectedProfile, 
    activeComponent, 
    activeChecksum, 
    activeDownloadUrl, 
    includeWifi, 
    wifiSsid, 
    wifiPassword, 
    wifiSecurity, 
    wifiHidden, 
    triggerConfig, 
    settingsInjectionStr
  ]);

  // Generate QR Code data URL dynamically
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
        console.error('Failed to generate Setup Wizard QR Code:', err);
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
    a.download = `android_setup_wizard_qr_${selectedProfile.id}_${Date.now()}.png`;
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
      a.download = `android_setup_wizard_qr_${selectedProfile.id}.svg`;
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
          <title>Android Setup Wizard Provisioning QR - ${selectedProfile.name}</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 30px; color: #111; text-align: center; }
            .card { max-width: 520px; margin: 0 auto; border: 2px solid #000; padding: 24px; border-radius: 12px; }
            h1 { font-size: 20px; margin-bottom: 2px; }
            p { font-size: 13px; color: #444; margin: 4px 0 16px 0; }
            img { width: 300px; height: 300px; margin: 8px 0; border: 1px solid #ddd; border-radius: 8px; }
            .oem-box { text-align: left; background: #eef2f6; padding: 12px; border-radius: 8px; font-size: 12px; margin-bottom: 12px; }
            .instructions { text-align: left; font-size: 12px; line-height: 1.5; background: #fdf6e2; padding: 12px; border-radius: 8px; border: 1px solid #ebd492; }
            .meta { font-size: 11px; color: #666; margin-top: 14px; font-family: monospace; }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>Android Setup Wizard (6-Tap) Provisioning</h1>
            <p>Standard AOSP / com.android.managedprovisioning format</p>
            <div class="oem-box">
              <strong>Active OEM Target:</strong> ${selectedProfile.name} (${selectedProfile.manufacturer})<br>
              <strong>Target Setup Package:</strong> <code>${selectedProfile.setupPackage}</code><br>
              <strong>Target Launcher:</strong> <code>${selectedProfile.launcherPackage}</code><br>
              <strong>Wi-Fi Network:</strong> ${includeWifi ? wifiSsid : 'Pre-connected'}
            </div>
            <img src="${qrDataUrl}" alt="Provisioning QR Code" />
            <div class="instructions">
              <strong>How to scan on phone:</strong><br>
              1. Power on device to Welcome ("Hi there") screen.<br>
              2. Tap 6 times rapidly on any blank spot on the screen.<br>
              3. Native Android camera will launch with "Scan QR code to set up device".<br>
              4. Scan this code. The phone auto-connects to Wi-Fi, installs the DPC agent, applies the OEM configuration, and exits the setup wizard!
            </div>
            <div class="meta">
              Format: ${encodingFormat} | DPC: ${activeComponent}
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
      a.download = `android_setup_wizard_sheet_${selectedProfile.id}.html`;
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
    <div className={`p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-6 ${className}`}>
      {/* Top Banner: Active OEM Profile Integration Notice */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 shrink-0">
            <QrIcon className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900 tracking-tight">
                Android Setup Wizard Built-in QR Generator
              </h3>
              <span className="px-2 py-0.5 text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-semibold">
                6-Tap Native OOBE
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              Encodes the currently active OEM configuration into standard <code className="text-blue-700 bg-blue-50 px-1 rounded font-mono">com.android.managedprovisioning</code> format readable by Android&apos;s built-in camera.
            </p>
          </div>
        </div>
      </div>

      {/* ACTIVE OEM CONFIGURATION SHOWCASE CARD */}
      <div className="p-4 rounded-xl bg-slate-50 border border-emerald-200 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-600 animate-pulse" />
            <div>
              <span className="text-[11px] text-slate-500 uppercase font-mono tracking-wider">Active OEM Target:</span>
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <span>{selectedProfile.name}</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-mono font-medium">
                  {selectedProfile.manufacturer}
                </span>
              </h4>
            </div>
          </div>

          {/* Quick OEM Switcher */}
          {onSelectProfile && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-600">Switch OEM:</span>
              <select
                value={selectedProfile.id}
                onChange={(e) => {
                  const found = OEM_PROFILES.find(p => p.id === e.target.value);
                  if (found) onSelectProfile(found);
                }}
                className="bg-white border border-slate-200 text-slate-900 rounded-lg px-2.5 py-1 text-xs cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              >
                {OEM_PROFILES.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.manufacturer})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Live OEM Details Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200 text-xs">
          <div className="p-2.5 rounded-lg bg-white border border-slate-200">
            <span className="text-[10px] text-slate-500 uppercase font-mono block">Primary Setup Package</span>
            <code className="text-blue-700 font-mono text-[11px] break-all block mt-0.5">
              {selectedProfile.setupPackage}
            </code>
          </div>

          <div className="p-2.5 rounded-lg bg-white border border-slate-200">
            <span className="text-[10px] text-slate-500 uppercase font-mono block">Target Launcher</span>
            <code className="text-emerald-700 font-mono text-[11px] break-all block mt-0.5">
              {selectedProfile.launcherPackage}
            </code>
          </div>

          <div className="p-2.5 rounded-lg bg-white border border-slate-200">
            <span className="text-[10px] text-slate-500 uppercase font-mono block">Database Injections</span>
            <span className="text-slate-700 text-[11px] font-mono block mt-0.5 truncate" title={settingsInjectionStr}>
              {selectedProfile.provisionSettings.length} flags ({selectedProfile.provisionSettings.map(s => s.key).join(', ')})
            </span>
          </div>

          <div className="p-2.5 rounded-lg bg-white border border-slate-200">
            <span className="text-[10px] text-slate-500 uppercase font-mono block">Exit Trigger Policy</span>
            <span className="text-amber-700 font-semibold text-[11px] block mt-0.5">
              {triggerConfig?.type === 'startup_immediate' ? 'Immediate on Startup' :
               triggerConfig?.type === 'time_interval' ? `After ${Math.round((triggerConfig?.intervalSeconds || 300) / 60)}m Timer` :
               `On Launch of ${triggerConfig?.triggerAppName || triggerConfig?.triggerAppPackage || 'App'}`}
            </span>
          </div>
        </div>
      </div>

      {/* MAIN TWO-COLUMN WORKSPACE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: LIVE SCANNABLE QR CODE CONTAINER */}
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
                  alt="Android Setup Wizard Provisioning QR Code"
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

          {/* Optical Target Indicator */}
          <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-600 font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
            <span>Setup Wizard 6-Tap Target Ready</span>
            <span aria-hidden="true">·</span>
            <span>{payloadString.length} bytes</span>
          </div>

          {/* Quick Action Buttons */}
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

          {/* Step-by-Step 6-Tap Instruction Card */}
          <div className="mt-5 w-full p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
            <h5 className="font-semibold text-slate-900 flex items-center gap-2 text-xs">
              <Smartphone className="w-4 h-4 text-emerald-600" />
              <span>How to Scan on Android Phone:</span>
            </h5>
            <ol className="space-y-2 text-slate-700 list-decimal list-inside pl-1 text-[11px] leading-relaxed">
              <li>
                <span className="text-slate-900 font-medium">Power on</span> your clean/wiped phone to the initial Welcome screen.
              </li>
              <li>
                <span className="text-emerald-700 font-medium">Tap 6 times rapidly</span> on any blank space on the screen.
              </li>
              <li>
                The special <span className="text-slate-900 font-medium">Android Setup Wizard QR Camera</span> will open.
              </li>
              <li>
                Point at this QR code. The device connects to Wi-Fi, installs the agent, applies the <strong className="text-blue-700">{selectedProfile.name}</strong> configuration, and dismisses the wizard!
              </li>
            </ol>
            <div className="pt-2 border-t border-slate-200 text-[10px] text-amber-800 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Note: Device Owner QR provisioning is an Android Enterprise feature for fresh, unmanaged devices. If Factory Reset Protection (FRP) is active, Android OS blocks enterprise QR scanning until verified.
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: CONFIGURATION CONTROLS & PAYLOAD VIEWER */}
        <div className="lg:col-span-7 space-y-4">
          {/* Format Encoding Standard Tabs */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-800 block">
                Standard Android Setup Wizard Format
              </label>
              <span className="text-[10px] text-emerald-700 font-mono font-semibold">
                AOSP Compliant
              </span>
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setEncodingFormat('aosp_json')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  encodingFormat === 'aosp_json'
                    ? 'bg-emerald-50 border-emerald-500 text-slate-900 ring-1 ring-emerald-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-emerald-700 flex items-center justify-between">
                  <span>AOSP UTF-8 JSON</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-emerald-200 font-mono text-emerald-700">Android 7-15+</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Official Android standard read natively by <code className="text-blue-700">ManagedProvisioning</code> on all modern Android devices.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setEncodingFormat('aosp_properties')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  encodingFormat === 'aosp_properties'
                    ? 'bg-blue-50 border-blue-500 text-slate-900 ring-1 ring-blue-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-blue-700 flex items-center justify-between">
                  <span>Java Properties</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-blue-200 font-mono text-blue-700">AOSP / POS</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  MIME format (<code className="text-slate-800">key=value</code>) supported by enterprise barcode scanners &amp; Zebra/Honeywell.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setEncodingFormat('knox_kme')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  encodingFormat === 'knox_kme'
                    ? 'bg-indigo-50 border-indigo-500 text-slate-900 ring-1 ring-indigo-500/20'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-indigo-700 flex items-center justify-between">
                  <span>Samsung Knox KME</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-indigo-200 font-mono text-indigo-700">Samsung One UI</span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Custom Knox Mobile Enrollment profile for Galaxy devices running SecSetupWizard.
                </div>
              </button>
            </div>
          </div>

          {/* DPC Agent Selection */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Device Policy Controller (DPC) Agent</span>
              </h4>
              <span className="text-[10px] font-mono text-slate-500">
                Downloaded during 6-tap setup
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDpcType('testdpc')}
                className={`p-2.5 rounded-lg border text-left cursor-pointer transition-all ${
                  dpcType === 'testdpc'
                    ? 'bg-emerald-50 border-emerald-500 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-emerald-700 flex items-center gap-1">
                  <span>Google TestDPC (Universal Reference)</span>
                  <span className="text-[9px] px-1 bg-white rounded border border-emerald-200">Recommended</span>
                </div>
                <div className="text-[10px] text-slate-600 mt-0.5">
                  Pre-configured with Google&apos;s official signature checksum. Works universally.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setDpcType('custom')}
                className={`p-2.5 rounded-lg border text-left cursor-pointer transition-all ${
                  dpcType === 'custom'
                    ? 'bg-blue-50 border-blue-500 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold text-xs text-blue-700">
                  Custom OEM / Enterprise APK
                </div>
                <div className="text-[10px] text-slate-600 mt-0.5">
                  Specify your own compiled APK download URL and signing certificate hash.
                </div>
              </button>
            </div>

            {dpcType === 'custom' && (
              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-600 font-medium block mb-0.5">Receiver Component</label>
                    <input
                      type="text"
                      value={customComponent}
                      onChange={(e) => setCustomComponent(e.target.value)}
                      placeholder="e.g. com.myorg.agent/.AdminReceiver"
                      className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-600 font-medium block mb-0.5">SHA-256 Checksum (Base64url)</label>
                    <input
                      type="text"
                      value={customChecksum}
                      onChange={(e) => setCustomChecksum(e.target.value)}
                      placeholder="e.g. gOAIdnf00whoGcQBpWZs3-..."
                      className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-[10px] text-slate-600 font-medium block mb-0.5">APK Download URL (HTTPS)</label>
                  <input
                    type="text"
                    value={customDownloadUrl}
                    onChange={(e) => setCustomDownloadUrl(e.target.value)}
                    placeholder="https://example.com/downloads/my_agent.apk"
                    className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Wi-Fi Credentials Configuration */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Wifi className="w-4 h-4 text-blue-600" />
                <span>Wi-Fi Network Auto-Join</span>
              </h4>
              <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeWifi}
                  onChange={(e) => setIncludeWifi(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 w-3.5 h-3.5 cursor-pointer"
                />
                <span className="text-[11px]">Embed in QR</span>
              </label>
            </div>

            {includeWifi ? (
              <div className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-600 font-medium block mb-0.5">SSID / Network Name</label>
                    <input
                      type="text"
                      value={wifiSsid}
                      onChange={(e) => setWifiSsid(e.target.value)}
                      placeholder="MyNetworkName"
                      className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-600 font-medium block mb-0.5">Password</label>
                    <input
                      type="text"
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      placeholder="Password"
                      className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] pt-1">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-600">Security:</span>
                    {(['WPA', 'WEP', 'NONE'] as const).map(sec => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setWifiSecurity(sec)}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                          wifiSecurity === sec ? 'bg-blue-600 text-white font-bold' : 'text-slate-600 hover:text-slate-900 bg-white border border-slate-200'
                        }`}
                      >
                        {sec}
                      </button>
                    ))}
                  </div>

                  <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wifiHidden}
                      onChange={(e) => setWifiHidden(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 w-3 h-3 cursor-pointer"
                    />
                    <span className="text-[10px]">Hidden SSID</span>
                  </label>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 italic">
                Device must be pre-connected to Wi-Fi or have an active cellular SIM card to download the DPC.
              </p>
            )}

            {/* Error Correction & Size Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-slate-200 text-[11px]">
              <div className="flex items-center gap-2">
                <span className="text-slate-600">Error Correction:</span>
                <div className="flex items-center gap-1 bg-white p-0.5 rounded border border-slate-200">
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
                <div className="flex items-center gap-1 bg-white p-0.5 rounded border border-slate-200">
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

          {/* Live Payload Preview with Copy */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 font-mono text-[11px]">
                Payload Data ({encodingFormat === 'aosp_json' ? 'AOSP JSON' : encodingFormat === 'aosp_properties' ? 'Properties' : 'Knox JSON'}):
              </span>
              <button
                type="button"
                onClick={handleCopyPayload}
                className="text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer font-medium text-[11px]"
              >
                {copiedKey === 'payload' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'payload' ? 'Copied Payload' : 'Copy Payload'}</span>
              </button>
            </div>
            <pre className="p-2.5 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-48 leading-relaxed">
              <code>{payloadString}</code>
            </pre>
          </div>
        </div>
      </div>

      {/* Enlarged Modal for High-Fidelity Off-Screen Scanning */}
      {isZoomed && qrDataUrl && (
        <div
          onClick={() => setIsZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 cursor-zoom-out animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 p-8 rounded-3xl shadow-2xl flex flex-col items-center max-w-md text-center"
          >
            <h4 className="text-base font-bold text-slate-900 mb-0.5">
              Android Setup Wizard (6-Tap) QR Code
            </h4>
            <p className="text-xs text-slate-600 mb-3">
              Target: <strong>{selectedProfile.name}</strong> ({selectedProfile.setupPackage})
            </p>
            <div className="p-3 bg-white border-2 border-slate-200 rounded-2xl shadow-inner">
              <img
                src={qrDataUrl}
                alt="Enlarged Provisioning QR Code"
                className="w-72 h-72 sm:w-84 sm:h-84 object-contain"
              />
            </div>
            <p className="mt-3 text-[11px] text-slate-600 font-mono">
              Tap 6 times on the phone&apos;s Welcome screen to launch camera
            </p>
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
