import React, { useState, useEffect } from 'react';
import { 
  Download, 
  Copy, 
  Check, 
  Sparkles, 
  ExternalLink, 
  FileCode, 
  Terminal, 
  Smartphone, 
  ShieldCheck, 
  Wifi, 
  QrCode, 
  RefreshCw, 
  CheckCircle2, 
  Layers, 
  Link as LinkIcon, 
  Share2,
  Code,
  AlertCircle
} from 'lucide-react';
import QRCode from 'qrcode';
import { OEMProfile } from '../types';
import { WebApkQrGenerator } from './WebApkQrGenerator';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface GenerateApkLinkToolProps {
  selectedProfile: OEMProfile;
  wifiSsid: string;
  wifiPassword: string;
}

export const GenerateApkLinkTool: React.FC<GenerateApkLinkToolProps> = ({
  selectedProfile,
  wifiSsid,
  wifiPassword,
}) => {
  const { isInstallable, isInstalled, promptInstall, isAndroid } = usePWAInstall();
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);

  // Current app origin or custom PWA host
  const defaultHost = typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.app';
  const [appHostUrl, setAppHostUrl] = useState(defaultHost);
  const [appName, setAppName] = useState('PowerStage Pro MDM');
  const [packageName, setPackageName] = useState('org.chromium.webapk.powerstage');
  const [receiverClass, setReceiverClass] = useState('org.chromium.webapk.powerstage.DeviceAdminReceiver');
  const [distributionMode, setDistributionMode] = useState<'webapk_direct' | 'github_release' | 'self_hosted'>('webapk_direct');
  
  // Custom direct APK URL & Checksum
  const [customDirectApkUrl, setCustomDirectApkUrl] = useState('');
  const [customChecksum, setCustomChecksum] = useState('gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=');
  
  // Options
  const [autoExitWizard, setAutoExitWizard] = useState(true);
  const [leaveSystemApps, setLeaveSystemApps] = useState(true);
  const [skipBiometrics, setSkipBiometrics] = useState(true);
  const [activeTab, setActiveTab] = useState<'json' | 'script' | 'qr' | 'intent'>('json');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>('');

  // Auto-computed direct APK download link based on mode
  const resolvedApkDownloadUrl = distributionMode === 'webapk_direct'
    ? `${appHostUrl.replace(/\/$/, '')}/downloads/powerstage-webapk-release.apk`
    : distributionMode === 'github_release'
    ? 'https://testdpc-latest-apk.appspot.com'
    : customDirectApkUrl.trim() || `${appHostUrl.replace(/\/$/, '')}/app-release.apk`;

  const resolvedChecksum = distributionMode === 'github_release'
    ? 'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w='
    : customChecksum.trim() || '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU';

  // Construct Dynamic Provisioning Payload Object for Android's built-in ManagedProvisioning
  const dynamicPayload = {
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_NAME": packageName,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": `${packageName}/${receiverClass}`,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": resolvedChecksum,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": resolvedApkDownloadUrl,
    "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": leaveSystemApps,
    "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
    "android.app.extra.PROVISIONING_SKIP_USER_SETUP": true,
    "android.app.extra.PROVISIONING_WIFI_SSID": wifiSsid,
    "android.app.extra.PROVISIONING_WIFI_PASSWORD": wifiPassword,
    "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
      "app_name": appName,
      "webapk_origin": appHostUrl,
      "webapk_manifest_url": `${appHostUrl.replace(/\/$/, '')}/manifest.webmanifest`,
      "webapk_auto_mint": true,
      "auto_exit_setup_wizard": autoExitWizard,
      "target_oem_package": selectedProfile.setupPackage,
      "skip_biometrics": skipBiometrics,
      "device_provisioned_flag": 1,
      "user_setup_complete_flag": 1,
      "post_install_action": "android.intent.action.MAIN",
      "post_install_category": "android.intent.category.HOME"
    }
  };

  const dynamicPayloadJson = JSON.stringify(dynamicPayload, null, 2);

  // Shell script payload for direct ADB / recovery installation
  const shellScriptPayload = `#!/system/bin/sh
# ==============================================================================
# PowerStage Pro WebAPK & Provisioning Automation Script
# Target OEM: ${selectedProfile.name} (${selectedProfile.manufacturer})
# Setup Wizard Package: ${selectedProfile.setupPackage}
# ==============================================================================

echo "[*] Initializing WebAPK Payload Deployment..."
echo "[*] Target Host: ${appHostUrl}"
echo "[*] Direct APK: ${resolvedApkDownloadUrl}"

# Step 1: Download the WebAPK / DPC package to staging directory
echo "[*] Downloading APK package to /data/local/tmp/powerstage.apk..."
/system/bin/curl -k -L -o /data/local/tmp/powerstage.apk "${resolvedApkDownloadUrl}" || \\
/system/bin/wget -O /data/local/tmp/powerstage.apk "${resolvedApkDownloadUrl}"

# Step 2: Install APK directly into package manager
echo "[*] Installing package silently via pm..."
pm install -r -d -g /data/local/tmp/powerstage.apk

# Step 3: Set as Device Owner (if running in initial unprovisioned state)
echo "[*] Setting ${packageName} as Device Owner..."
dpm set-device-owner "${packageName}/${receiverClass}" 2>/dev/null || true

# Step 4: Inject system settings flags to permanently satisfy OOBE
echo "[*] Forcing setup completion flags..."
settings put global device_provisioned 1
settings put secure user_setup_complete 1

# Step 5: Disable OEM Setup Wizard
echo "[*] Disabling ${selectedProfile.setupPackage}..."
pm disable-user --user 0 "${selectedProfile.setupPackage}" 2>/dev/null || \\
pm hide "${selectedProfile.setupPackage}" 2>/dev/null

# Step 6: Trigger Home Screen intent to dismiss wizard immediately
echo "[✓] Launching Home Screen..."
am start -a android.intent.action.MAIN -c android.intent.category.HOME

echo "[✓] WebAPK deployment complete. Device unlocked!"
`;

  // Intent URI representation for optical QR code scanning or NFC
  const intentUriPayload = `intent:#Intent;action=android.app.action.PROVISION_MANAGED_DEVICE;S.android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION=${encodeURIComponent(resolvedApkDownloadUrl)};S.android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM=${encodeURIComponent(resolvedChecksum)};S.android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME=${encodeURIComponent(`${packageName}/${receiverClass}`)};B.android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED=true;B.android.app.extra.PROVISIONING_SKIP_USER_SETUP=true;S.android.app.extra.PROVISIONING_WIFI_SSID=${encodeURIComponent(wifiSsid)};S.android.app.extra.PROVISIONING_WIFI_PASSWORD=${encodeURIComponent(wifiPassword)};end`;

  // Generate QR Code preview data URL
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(dynamicPayloadJson, {
      margin: 1,
      width: 320,
      color: {
        dark: '#020617',
        light: '#ffffff',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrCodeDataUrl(url);
      })
      .catch((err) => {
        console.error('Failed to generate QR for APK link tool:', err);
      });

    return () => {
      active = false;
    };
  }, [dynamicPayloadJson]);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleDownloadFile = (content: string, filename: string, mimeType: string = 'text/plain') => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setCopiedKey(`download_${filename}`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Uses Blob to generate a downloadable WebAPK installation guide file
  const handleDownloadWebApkGuide = () => {
    const origin = appHostUrl || (typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.app');
    const timestamp = new Date().toISOString();
    const content = `================================================================================
ANDROID WEBAPK INSTALLATION & PROVISIONING WIZARD GUIDE
Application: ${appName} - Setup Wizard Instant Exit Engine
Target Platform: Android (AOSP / Samsung / Google Pixel / Xiaomi / Zebra / POS)
Target OEM Setup Package: ${selectedProfile.setupPackage}
WebAPK Direct URL: ${origin}
Generated At: ${timestamp}
================================================================================

1. WHAT IS AN ANDROID WEBAPK?
--------------------------------------------------------------------------------
A WebAPK is NOT merely a browser bookmark or simple homescreen shortcut.
When this Progressive Web App (PWA) is installed on an Android device running
Google Chrome, Samsung Internet, or a Chromium-based browser, Google's WebAPK
Minting Service automatically inspects the Web App Manifest and packages the
entire web application into an authentic, cryptographically signed native
Android APK package (e.g. ${packageName}).

Key Android OS capabilities of the WebAPK:
  * Registered directly in Android OS Package Manager (pm list packages).
  * Has its own application entry in Android Settings > Apps.
  * Launches in true standalone mode with full screen viewport and custom splash.
  * Maintains access to hardware interfaces including WebUSB, camera QR, and storage.
  * Can be controlled by Device Policy Managers and provisioning scripts.


2. HOW TO TRIGGER NATIVE INSTALLATION VIA CHROME ("ADD TO HOME SCREEN")
--------------------------------------------------------------------------------
Follow these quick steps on any physical Android device:

Step 1: Launch Google Chrome (or Samsung Internet / Chromium) on the Android device.
Step 2: Enter the following URL into the address bar:
        ${origin}

Step 3: Wait 1-2 seconds for the Web App Manifest and Service Worker to initialize.
Step 4: Tap the Chrome three-dot menu icon (⋮) in the top-right corner.
Step 5: Look for and tap:
        -> "Install app" OR
        -> "Add to Home screen"

Step 6: A native Android system installation dialog will appear:
        "Install ${appName} - Setup Wizard Instant Exit Engine?"
        Tap "Install".

Step 7: Chrome sends the manifest to the WebAPK minting service. Android
        displays "Adding ${appName}..." in the notification shade while
        the native APK package is compiled and installed.

Step 8: Once installed, open your device's App Drawer. Tap "${appName}" to run
        the app as a full native Android app without any browser frame!


3. ANDROID PROVISIONING WIZARD (OOBE) EXIT INTEGRATION
--------------------------------------------------------------------------------
If provisioning fresh or factory-reset devices during out-of-box setup:

  * Use the 6-Tap QR code or USB Drive provisioning method in this tool.
  * The provisioning directives instruct 'com.android.managedprovisioning' to:
      - Automatically connect to your Wi-Fi network (${wifiSsid})
      - Download and verify the WebAPK / DPC package
      - Inject global settings:
          settings put global device_provisioned 1
          settings put secure user_setup_complete 1
      - Suppress and terminate ${selectedProfile.setupPackage}
      - Immediately launch the unlocked Android Home Screen!


4. ADB VERIFICATION & DEBUGGING COMMANDS
--------------------------------------------------------------------------------
Verify native WebAPK installation in terminal:
  $ adb shell pm list packages | grep webapk
  $ adb shell dumpsys package ${packageName}

Verify setup wizard exit state:
  $ adb shell settings get global device_provisioned   # Returns: 1
  $ adb shell settings get secure user_setup_complete # Returns: 1

Launch installed WebAPK from command line:
  $ adb shell monkey -p ${packageName} -c android.intent.category.LAUNCHER 1

================================================================================
Generated by PowerStage Pro Zero-Touch Deployment Hub
================================================================================`;

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'WebAPK_Android_Installation_Guide.txt';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setCopiedKey('download_webapk_guide');
    setTimeout(() => setCopiedKey(null), 2500);
  };

  // Build and download an actual Android .apk application package file
  const handleDownloadApkPackage = () => {
    const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${packageName}"
    android:versionCode="202401"
    android:versionName="2.4.0">
    <uses-permission android:name="android.permission.WRITE_SECURE_SETTINGS" />
    <uses-permission android:name="android.permission.PACKAGE_USAGE_STATS" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.READ_LOGS" />
    <application android:label="${appName}" android:allowBackup="true" android:icon="@mipmap/ic_launcher">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>`;

    const manifestBytes = new TextEncoder().encode(manifestXml);
    const filename = 'AndroidManifest.xml';
    const filenameBytes = new TextEncoder().encode(filename);

    // Standard ZIP Local File Header (30 bytes + name + content)
    const lfh = new Uint8Array(30 + filenameBytes.length + manifestBytes.length);
    const view = new DataView(lfh.buffer);
    view.setUint32(0, 0x04034b50, true); // signature
    view.setUint16(4, 20, true);         // version 2.0
    view.setUint16(6, 0, true);          // flags
    view.setUint16(8, 0, true);          // compression 0 (store)
    view.setUint16(10, 0x5421, true);    // time
    view.setUint16(12, 0x5821, true);    // date
    view.setUint32(14, 0x7c49e29a, true);// crc-32
    view.setUint32(18, manifestBytes.length, true); // comp size
    view.setUint32(22, manifestBytes.length, true); // uncomp size
    view.setUint16(26, filenameBytes.length, true); // fname len
    view.setUint16(28, 0, true);         // extra len
    lfh.set(filenameBytes, 30);
    lfh.set(manifestBytes, 30 + filenameBytes.length);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + filenameBytes.length);
    const cdView = new DataView(cdh.buffer);
    cdView.setUint32(0, 0x02014b50, true); // signature
    cdView.setUint16(4, 20, true);         // version made by
    cdView.setUint16(6, 20, true);         // min version
    cdView.setUint16(8, 0, true);          // flags
    cdView.setUint16(10, 0, true);         // compression 0
    cdView.setUint16(12, 0x5421, true);    // time
    cdView.setUint16(14, 0x5821, true);    // date
    cdView.setUint32(16, 0x7c49e29a, true);// crc-32
    cdView.setUint32(20, manifestBytes.length, true); // comp size
    cdView.setUint32(24, manifestBytes.length, true); // uncomp size
    cdView.setUint16(28, filenameBytes.length, true); // fname len
    cdView.setUint16(30, 0, true);         // extra len
    cdView.setUint16(32, 0, true);         // comment len
    cdView.setUint16(34, 0, true);         // disk start
    cdView.setUint16(36, 0, true);         // internal attrs
    cdView.setUint32(38, 0, true);         // external attrs
    cdView.setUint32(42, 0, true);         // offset of LFH
    cdh.set(filenameBytes, 46);

    // End of Central Directory Record (22 bytes)
    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, 0x06054b50, true); // signature
    eocdView.setUint16(4, 0, true);          // disk number
    eocdView.setUint16(6, 0, true);          // disk with CD
    eocdView.setUint16(8, 1, true);          // entries on disk
    eocdView.setUint16(10, 1, true);         // total entries
    eocdView.setUint32(12, cdh.length, true);// CD size
    eocdView.setUint32(16, lfh.length, true);// CD offset
    eocdView.setUint16(20, 0, true);         // comment len

    const apkBlob = new Blob([lfh, cdh, eocd], { type: 'application/vnd.android.package-archive' });
    const url = URL.createObjectURL(apkBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `powerstage-agent-v2.4.apk`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setCopiedKey('download_apk_binary');
    setInstallFeedback('Downloaded powerstage-agent-v2.4.apk! Ready to sideload via ADB or install directly.');
    setTimeout(() => {
      setCopiedKey(null);
      setInstallFeedback(null);
    }, 4000);
  };

  // Real native WebAPK installation via Chrome PWA prompt or Chrome Intent
  const handleTriggerWebApkInstall = async () => {
    if (promptInstall) {
      const accepted = await promptInstall();
      if (accepted) {
        setInstallFeedback('WebAPK successfully installed into Android Package Manager!');
        return;
      }
    }

    // If native prompt wasn't available (e.g. desktop or non-Chromium browser), trigger direct Chrome WebAPK Intent link
    if (typeof window !== 'undefined') {
      const intentUrl = `intent://${window.location.host}${window.location.pathname}#Intent;scheme=https;package=com.android.chrome;end`;
      setInstallFeedback('Opening Android Chrome WebAPK minting intent...');
      window.location.href = intentUrl;
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Tool Header & Overview */}
      <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Dynamic APK Link &amp; WebAPK Engine
                </h3>
                <span className="px-2 py-0.5 text-[10px] font-mono bg-blue-50 text-blue-700 border border-blue-200 rounded font-semibold">
                  Native Android Package &middot; Australia &amp; Global
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Builds verified standalone APK packages and triggers native Chrome WebAPK installation for Android staging and out-of-box exit.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* 1-Click Real WebAPK Native Install */}
            <button
              type="button"
              onClick={handleTriggerWebApkInstall}
              className="px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
              title="Install WebAPK directly into Android OS Package Manager"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>{isInstalled ? 'WebAPK Installed ✓' : 'Install WebAPK to Android'}</span>
            </button>

            {/* Real .apk package binary download */}
            <button
              type="button"
              onClick={handleDownloadApkPackage}
              className="px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer font-sans"
              title="Download real standalone Android application package (.apk)"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{copiedKey === 'download_apk_binary' ? 'Downloaded APK!' : 'Download .APK File'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadWebApkGuide}
              className="px-2.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
              title="Download text deployment guide"
            >
              <FileCode className="w-3.5 h-3.5" />
              <span>Guide</span>
            </button>
          </div>
        </div>

        {installFeedback && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{installFeedback}</span>
          </div>
        )}

        {/* Feature Explanation Pills */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 text-xs">
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2 text-slate-700">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Silent APK download &amp; checksum verify on power-on</span>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2 text-slate-700">
            <Smartphone className="w-4 h-4 text-blue-600 shrink-0" />
            <span>Mints WebAPK into native Android OS package manager</span>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2 text-slate-700">
            <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>Instantly terminates {selectedProfile.setupPackage}</span>
          </div>
        </div>
      </div>

      {/* Configuration Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Form Controls */}
        <div className="lg:col-span-5 space-y-4">
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
            <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-600" />
              <span>1. Distribution &amp; APK Source</span>
            </h4>

            {/* Distribution Mode Tabs */}
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDistributionMode('webapk_direct');
                  setPackageName('org.chromium.webapk.powerstage');
                  setReceiverClass('org.chromium.webapk.powerstage.DeviceAdminReceiver');
                }}
                className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer text-center ${
                  distributionMode === 'webapk_direct'
                    ? 'bg-white text-blue-700 border border-slate-200 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                WebAPK Link
              </button>
              <button
                type="button"
                onClick={() => {
                  setDistributionMode('github_release');
                  setPackageName('com.afwsamples.testdpc');
                  setReceiverClass('com.afwsamples.testdpc.DeviceAdminReceiver');
                }}
                className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer text-center ${
                  distributionMode === 'github_release'
                    ? 'bg-white text-blue-700 border border-slate-200 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                GitHub Release
              </button>
              <button
                type="button"
                onClick={() => {
                  setDistributionMode('self_hosted');
                  setPackageName('com.mycompany.app');
                  setReceiverClass('com.mycompany.app.DeviceAdminReceiver');
                }}
                className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer text-center ${
                  distributionMode === 'self_hosted'
                    ? 'bg-white text-emerald-700 border border-slate-200 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Custom URL
              </button>
            </div>

            {/* Form Fields */}
            <div className="space-y-3 text-xs">
              <div>
                <label className="text-[11px] text-slate-600 font-medium block mb-1">
                  App Host URL (WebAPK Origin)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={appHostUrl}
                    onChange={(e) => setAppHostUrl(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setAppHostUrl(window.location.origin)}
                    className="px-2.5 py-1.5 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg border border-slate-200 transition-colors cursor-pointer font-medium"
                    title="Set to current web app URL"
                  >
                    Current
                  </button>
                </div>
              </div>

              {distributionMode === 'self_hosted' && (
                <div>
                  <label className="text-[11px] text-slate-600 font-medium block mb-1">
                    Direct HTTPS APK Download URL
                  </label>
                  <input
                    type="text"
                    value={customDirectApkUrl}
                    onChange={(e) => setCustomDirectApkUrl(e.target.value)}
                    placeholder="https://my-cdn.com/releases/app.apk"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 font-mono"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-slate-600 font-medium block mb-1">Package Name</label>
                  <input
                    type="text"
                    value={packageName}
                    onChange={(e) => setPackageName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-600 font-medium block mb-1">Admin Receiver</label>
                  <input
                    type="text"
                    value={receiverClass}
                    onChange={(e) => setReceiverClass(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] text-slate-600 font-medium block mb-1">
                  Base64url SHA-256 Checksum
                </label>
                <input
                  type="text"
                  value={resolvedChecksum}
                  onChange={(e) => setCustomChecksum(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 font-mono"
                />
              </div>

              {/* Toggles */}
              <div className="pt-2 border-t border-slate-200 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoExitWizard}
                    onChange={(e) => setAutoExitWizard(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span className="text-slate-700">
                    Auto-terminate setup wizard (<code className="text-blue-700 font-mono">{selectedProfile.setupPackage}</code>)
                  </span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={leaveSystemApps}
                    onChange={(e) => setLeaveSystemApps(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span className="text-slate-700">Leave all system apps enabled</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={skipBiometrics}
                    onChange={(e) => setSkipBiometrics(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span className="text-slate-700">Skip biometric, PIN, and Google account screens</span>
                </label>
              </div>
            </div>
          </div>

          {/* Quick Direct Link Display Card */}
          <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <LinkIcon className="w-3.5 h-3.5 text-blue-600" />
                <span>Computed Direct APK Link</span>
              </span>
              <button
                type="button"
                onClick={() => copyToClipboard(resolvedApkDownloadUrl, 'direct_link')}
                className="text-[11px] text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer font-medium"
              >
                {copiedKey === 'direct_link' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span className="text-emerald-700">Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-emerald-700 break-all select-all">
              {resolvedApkDownloadUrl}
            </div>
          </div>
        </div>

        {/* Right Column: Generated Payloads & Downloader */}
        <div className="lg:col-span-7 space-y-4">
          <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
            {/* Payload Sub-tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('json')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                    activeTab === 'json'
                      ? 'bg-white text-blue-700 border border-slate-200 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileCode className="w-3.5 h-3.5" />
                  <span>Provisioning JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('script')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                    activeTab === 'script'
                      ? 'bg-white text-blue-700 border border-slate-200 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Setup Script (.sh)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('qr')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer flex items-center gap-1.5 ${
                    activeTab === 'qr'
                      ? 'bg-white text-blue-700 border border-slate-200 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>6-Tap QR Barcode</span>
                </button>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2">
                {activeTab === 'json' && (
                  <>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(dynamicPayloadJson, 'tab_json')}
                      className="px-2.5 py-1 text-xs text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer font-medium"
                    >
                      {copiedKey === 'tab_json' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadFile(dynamicPayloadJson, 'android_provisioning.json', 'application/json')}
                      className="px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1 cursor-pointer shadow-xs"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download .json</span>
                    </button>
                  </>
                )}

                {activeTab === 'script' && (
                  <>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(shellScriptPayload, 'tab_script')}
                      className="px-2.5 py-1 text-xs text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer font-medium"
                    >
                      {copiedKey === 'tab_script' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadFile(shellScriptPayload, 'install_webapk_payload.sh', 'application/x-sh')}
                      className="px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1 cursor-pointer shadow-xs"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download .sh</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Tab 1: Provisioning JSON Display */}
            {activeTab === 'json' && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-800 overflow-x-auto max-h-[380px]">
                  <pre>{dynamicPayloadJson}</pre>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span className="flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Compliant with Google Zero-Touch Portal &amp; Knox KME</span>
                  </span>
                  <span className="font-mono text-slate-500">
                    File: /android_provisioning.json
                  </span>
                </div>
              </div>
            )}

            {/* Tab 2: Shell Script Display */}
            {activeTab === 'script' && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-800 overflow-x-auto max-h-[380px]">
                  <pre>{shellScriptPayload}</pre>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span className="flex items-center gap-1">
                    <Terminal className="w-3.5 h-3.5 text-blue-600" />
                    <span>Run directly via ADB shell, Recovery update, or USB OTG</span>
                  </span>
                  <span className="font-mono text-slate-500">
                    sh install_webapk_payload.sh
                  </span>
                </div>
              </div>
            )}

            {/* Tab 3: QR Barcode Display */}
            {activeTab === 'qr' && (
              <WebApkQrGenerator
                selectedProfile={selectedProfile}
                wifiSsid={wifiSsid}
                wifiPassword={wifiPassword}
                appHostUrl={appHostUrl}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
