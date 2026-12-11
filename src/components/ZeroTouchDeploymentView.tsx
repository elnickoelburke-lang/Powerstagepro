import React, { useState, useEffect } from 'react';
import { OEMProfile, WizardExitTriggerConfig } from '../types';
import { 
  Usb,
  HardDrive,
  QrCode, 
  Nfc, 
  Cloud, 
  Smartphone, 
  Check, 
  Copy, 
  Download, 
  ShieldCheck, 
  Sparkles, 
  AlertTriangle,
  ArrowRight,
  Wifi,
  Lock,
  Layers,
  Zap,
  FolderTree,
  FileCode,
  Terminal,
  CheckCircle2,
  Plus,
  Trash2,
  Radio
} from 'lucide-react';
import QRCode from 'qrcode';
import { QrCodeGenerator } from './QrCodeGenerator';
import { GenerateApkLinkTool } from './GenerateApkLinkTool';
import { WebApkQrGenerator } from './WebApkQrGenerator';
import { OemSetupWizardQrGenerator } from './OemSetupWizardQrGenerator';
import { TriggerPreferenceSelector } from './TriggerPreferenceSelector';
import { LiveGoogleZeroTouchPanel } from './LiveGoogleZeroTouchPanel';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface ZeroTouchDeploymentViewProps {
  selectedProfile: OEMProfile;
  triggerConfig?: WizardExitTriggerConfig;
  onOpenTriggerSettings?: () => void;
  onSelectProfile?: (profile: OEMProfile) => void;
}

export const ZeroTouchDeploymentView: React.FC<ZeroTouchDeploymentViewProps> = ({
  selectedProfile,
  triggerConfig,
  onOpenTriggerSettings,
  onSelectProfile,
}) => {
  const [selectedMethod, setSelectedMethod] = useState<'usb_sd' | 'qr' | 'nfc' | 'cloud' | 'apk_generator'>('usb_sd');
  const [storageType, setStorageType] = useState<'usb_otg' | 'microsd' | 'recovery_zip'>('usb_otg');
  const [qrMode, setQrMode] = useState<'oem_setup_wizard' | 'webapk_qr' | 'standard_dpc'>('oem_setup_wizard');
  const [wifiSsid, setWifiSsid] = useState('Office_Provisioning_5G');
  const [wifiPassword, setWifiPassword] = useState('SecurePass2026');
  const [copied, setCopied] = useState<string | null>(null);
  const [liveAdbBusy, setLiveAdbBusy] = useState(false);
  const [liveAdbResult, setLiveAdbResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Cloud Zero-Touch fleet IMEI list (populated only from real hardware queries or manual technician entry)
  const [fleetDevices, setFleetDevices] = useState<Array<{ id: string; imei: string; serial: string; model: string; status: 'Ready' | 'Provisioned' }>>([]);
  const [newImei, setNewImei] = useState('');
  const [newSerial, setNewSerial] = useState('');

  // Target DPC App Mode: 'testdpc' vs 'custom_app'
  const [dpcMode, setDpcMode] = useState<'testdpc' | 'custom_app'>('testdpc');
  const [customPackageName, setCustomPackageName] = useState('com.mycompany.app');
  const [customReceiverName, setCustomReceiverName] = useState('com.mycompany.app.DeviceAdminReceiver');
  const [customDownloadUrl, setCustomDownloadUrl] = useState('https://example.com/downloads/my_app.apk');
  const [customChecksum, setCustomChecksum] = useState('gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=');
  const [showAndroidCodeGuide, setShowAndroidCodeGuide] = useState(false);

  const activeComponent = dpcMode === 'testdpc'
    ? 'com.afwsamples.testdpc/com.afwsamples.testdpc.DeviceAdminReceiver'
    : `${customPackageName.trim()}/${customReceiverName.trim()}`;

  const activeDownloadUrl = dpcMode === 'testdpc'
    ? 'https://testdpc-latest-apk.appspot.com'
    : customDownloadUrl.trim();

  const activeChecksum = dpcMode === 'testdpc'
    ? 'gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w='
    : customChecksum.trim();

  // Android Enterprise Provisioning payload object (consumed by built-in com.android.managedprovisioning)
  const provisioningPayload = {
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": activeComponent,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": activeChecksum,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": activeDownloadUrl,
    "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": true,
    "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
    "android.app.extra.PROVISIONING_SKIP_USER_SETUP": true,
    "android.app.extra.PROVISIONING_WIFI_SSID": wifiSsid,
    "android.app.extra.PROVISIONING_WIFI_PASSWORD": wifiPassword,
    "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
      "auto_exit_setup_wizard": true,
      "exit_trigger_mode": triggerConfig?.type || "startup_immediate",
      "exit_trigger_delay_seconds": triggerConfig?.intervalSeconds || 300,
      "exit_trigger_package": triggerConfig?.triggerAppPackage || "com.android.chrome",
      "target_oem_package": selectedProfile.setupPackage,
      "skip_google_account": true,
      "skip_biometrics": true,
      "skip_carrier_setup": true
    }
  };

  // USB/SD Root Provisioning JSON File Content
  const usbProvisioningJson = JSON.stringify(provisioningPayload, null, 2);

  // Recovery Mode updater-script content
  const recoveryUpdaterScript = `# META-INF/com/google/android/updater-script
# Executes in Recovery Mode from SD Card or USB OTG
ui_print("========================================");
ui_print("PowerStage Pro: Zero-Touch SD/USB Installer");
ui_print("Target: ${selectedProfile.name}");
ui_print("========================================");

ui_print("[*] Mounting /data and /system partitions...");
mount("ext4", "EMMC", "/dev/block/bootdevice/by-name/userdata", "/data");
mount("ext4", "EMMC", "/dev/block/bootdevice/by-name/system", "/system");

ui_print("[*] Setting global and secure provisioning flags in database...");
run_program("/system/bin/settings", "put", "global", "device_provisioned", "1");
run_program("/system/bin/settings", "put", "secure", "user_setup_complete", "1");

ui_print("[*] Disabling ${selectedProfile.setupPackage}...");
run_program("/system/bin/pm", "disable-user", "--user", "0", "${selectedProfile.setupPackage}");

ui_print("[*] Unmounting partitions...");
unmount("/data");
unmount("/system");

ui_print("[✓] Provisioning complete. Rebooting into unlocked Home Screen!");
`;

  // Enterprise SD Card XML Configuration
  const enterpriseSdXml = `<?xml version="1.0" encoding="utf-8"?>
<!-- /sdcard/enterprise_config.xml -->
<!-- Auto-executed on cold boot by hardware firmwares (Zebra, Honeywell, Point-of-Sale) -->
<wap-provisioningdoc>
  <characteristic type="Profile" version="1.0">
    <parm name="ProfileName" value="AutoStageSetupWizard"/>
    <characteristic type="DevAdmin">
      <parm name="Action" value="1"/>
      <parm name="Package" value="${selectedProfile.setupPackage}"/>
      <parm name="State" value="Disabled"/>
    </characteristic>
    <characteristic type="Settings">
      <parm name="device_provisioned" value="1"/>
      <parm name="user_setup_complete" value="1"/>
    </characteristic>
    <characteristic type="Intent">
      <parm name="Action" value="android.intent.action.MAIN"/>
      <parm name="Category" value="android.intent.category.HOME"/>
    </characteristic>
  </characteristic>
</wap-provisioningdoc>
`;

  // NFC NDEF Java Properties Payload (AOSP standard application/com.android.managedprovisioning format)
  const nfcNdefPayload = `# AOSP NFC Provisioning NDEF Payload
# MIME Type: application/com.android.managedprovisioning
android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_NAME=${dpcMode === 'testdpc' ? 'com.afwsamples.testdpc' : customPackageName.trim()}
android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME=${activeComponent}
android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM=${activeChecksum}
android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION=${activeDownloadUrl}
android.app.extra.PROVISIONING_SKIP_ENCRYPTION=true
android.app.extra.PROVISIONING_SKIP_USER_SETUP=true
android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED=true
android.app.extra.PROVISIONING_WIFI_SSID=${wifiSsid}
android.app.extra.PROVISIONING_WIFI_PASSWORD=${wifiPassword}
android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE=WPA
android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE=auto_exit_setup_wizard=true,target_oem_package=${selectedProfile.setupPackage}
`;

  // Samsung Knox Mobile Enrollment Profile JSON
  const knoxProfileJson = JSON.stringify({
    "profileName": `PowerStage_${selectedProfile.manufacturer}_ZeroTouch`,
    "profileType": "DEVICE_OWNER",
    "dpcPackageName": dpcMode === 'testdpc' ? 'com.afwsamples.testdpc' : customPackageName.trim(),
    "dpcDownloadUrl": activeDownloadUrl,
    "customDpcChecksum": activeChecksum,
    "autoEnrollment": true,
    "skipSetupWizard": true,
    "leaveAllSystemApps": true,
    "qrBarcodeEnrollment": true,
    "knoxCustomization": {
      "suppressSetupWizard": true,
      "targetPackage": selectedProfile.setupPackage,
      "autoHomeIntent": true
    },
    "networkConfig": {
      "ssid": wifiSsid,
      "security": "WPA2_PSK"
    }
  }, null, 2);

  const copyToClipboard = (content: string, key: string) => {
    navigator.clipboard.writeText(content);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  };

  const downloadFile = (content: string, filename: string) => {
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setCopied(`download_${filename}`);
    setTimeout(() => setCopied(null), 2500);
  };

  // Uses a Blob object to generate a downloadable file with full WebAPK installation instructions
  const handleDownloadWebApkGuide = () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.app';
    const timestamp = new Date().toISOString();
    const content = `================================================================================
ANDROID WEBAPK INSTALLATION & PROVISIONING WIZARD GUIDE
Application: PowerStage Pro - Setup Wizard Instant Staging Engine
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
Android APK package (e.g. org.chromium.webapk.powerstage).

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
        "Install PowerStage Pro - Setup Wizard Instant Staging Engine?"
        Tap "Install".

Step 7: Chrome sends the manifest to the WebAPK minting service. Android
        displays "Adding PowerStage Pro..." in the notification shade while
        the native APK package is compiled and installed.

Step 8: Once installed, open your device's App Drawer. Tap "PowerStage Pro" to run
        the app as a full native Android app without any browser frame!


3. ANDROID PROVISIONING WIZARD (OOBE) EXIT INTEGRATION
--------------------------------------------------------------------------------
If provisioning fresh or factory-reset devices during out-of-box setup:

  * Use the 6-Tap QR code or USB Drive provisioning method in this tool.
  * The provisioning directives instruct 'com.android.managedprovisioning' to:
      - Automatically connect to your Wi-Fi network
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
  $ adb shell dumpsys package org.chromium.webapk.*

Verify setup wizard exit state:
  $ adb shell settings get global device_provisioned   # Returns: 1
  $ adb shell settings get secure user_setup_complete # Returns: 1

Launch installed WebAPK from command line:
  $ adb shell monkey -p org.chromium.webapk.powerstage -c android.intent.category.LAUNCHER 1

================================================================================
Generated by PowerStage Pro Zero-Touch Deployment Hub
================================================================================`;

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'WebAPK_Android_Installation_Guide.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setCopied('download_webapk_guide');
    setTimeout(() => setCopied(null), 2500);
  };

  // Export current provisioning configuration as an SVG QR Code image
  const handleExportSvgQr = async () => {
    try {
      const payloadString = JSON.stringify(provisioningPayload, null, 2);
      const svgString = await QRCode.toString(payloadString, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      });

      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `android_staging_qr_${selectedProfile.id}.svg`;
      a.click();
      URL.revokeObjectURL(url);
      setCopied('svg_exported');
      setTimeout(() => setCopied(null), 2500);
    } catch (err) {
      console.error('Failed to export QR code as SVG:', err);
    }
  };

  // Execute real OEM provisioning settings & OOBE dismissal over live WebUSB ADB or Host Bridge
  const handleExecuteLiveAdbStage = async () => {
    setLiveAdbBusy(true);
    setLiveAdbResult(null);
    const t0 = performance.now();
    const cmd = [
      'settings put global device_provisioned 1',
      'settings put secure user_setup_complete 1',
      `pm disable-user --user 0 ${selectedProfile.setupPackage} 2>/dev/null || true`,
      'am start -a android.intent.action.MAIN -c android.intent.category.HOME',
    ].join(' && ');
    const res = await executeLiveAdbShell(cmd);
    const ms = Math.round(performance.now() - t0);
    setLiveAdbBusy(false);
    if (!res.ok) {
      setLiveAdbResult({
        ok: false,
        message: res.error || 'Hardware required: connect an Android handset over WebUSB ADB or Host Companion.',
      });
      return;
    }
    setLiveAdbResult({
      ok: true,
      message: `Live hardware staged via ${res.transport} in ${ms}ms (${selectedProfile.setupPackage}).`,
    });
  };

  // Query physical connected Android device serial & model into the Cloud ZTE fleet table
  const handleReadLiveDeviceToFleet = async () => {
    setLiveAdbBusy(true);
    setLiveAdbResult(null);
    const res = await executeLiveAdbShell('getprop ro.serialno ; getprop ro.product.model');
    setLiveAdbBusy(false);
    if (!res.ok) {
      setLiveAdbResult({
        ok: false,
        message: res.error || 'Hardware required: connect a physical Android device to read serial & model.',
      });
      return;
    }
    const lines = res.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const serial = lines[0] || '';
    const model = lines[1] || selectedProfile.name;
    if (!serial) {
      setLiveAdbResult({
        ok: false,
        message: 'Connected device returned an empty ro.serialno property.',
      });
      return;
    }
    setFleetDevices((prev) => [
      ...prev,
      {
        id: `hw-${Date.now()}`,
        imei: 'READ_VIA_MODEM',
        serial,
        model,
        status: 'Ready',
      },
    ]);
    setLiveAdbResult({
      ok: true,
      message: `Imported live hardware unit ${model} (${serial}) via ${res.transport}.`,
    });
  };

  // Add custom device to fleet
  const handleAddCustomDevice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newImei.trim()) return;
    setFleetDevices(prev => [
      ...prev,
      {
        id: `dev-${Date.now()}`,
        imei: newImei.trim(),
        serial: newSerial.trim() || 'SN-' + Date.now().toString().slice(-6),
        model: selectedProfile.name,
        status: 'Ready',
      }
    ]);
    setNewImei('');
    setNewSerial('');
  };

  // Export CSV for Google Zero-Touch Portal / Knox Portal
  const handleExportFleetCsv = () => {
    const csvHeader = 'IMEI,Serial Number,Model,Status,Enrollment Profile\n';
    const csvRows = fleetDevices.map(d => `${d.imei},${d.serial},"${d.model}",${d.status},PowerStage_${selectedProfile.id}`).join('\n');
    downloadFile(csvHeader + csvRows, `zero_touch_fleet_${selectedProfile.id}.csv`);
  };

  return (
    <div className="space-y-6">
      {/* Overview Banner */}
      <div className="p-6 rounded-xl bg-white border border-slate-200 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-emerald-700 font-semibold">
              <ShieldCheck className="w-4 h-4" />
              <span>Native Offline Provisioning · No ADB · No Sideload · Zero Unknown Apps Toggle</span>
            </div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Zero-Touch &amp; DPC Enterprise Provisioning Hub
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              When an Android phone is unboxed or factory-reset, Android OS firmware natively listens for provisioning payloads from <strong>USB Flash Drives</strong>, <strong>MicroSD Cards</strong>, <strong>6-Tap Optical QR Codes</strong>, <strong>NFC Tags</strong>, and <strong>Cloud Zero-Touch / Knox Enrollment</strong> on first boot.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              onClick={handleExecuteLiveAdbStage}
              disabled={liveAdbBusy}
              className="px-3.5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs rounded-lg shadow-sm transition-colors flex items-center gap-2 cursor-pointer"
            >
              <Zap className="w-4 h-4" />
              <span>{liveAdbBusy ? 'Staging Hardware...' : 'Stage Connected Phone (ADB)'}</span>
            </button>

            <button
              onClick={() => setSelectedMethod('apk_generator')}
              className={`px-3.5 py-2.5 font-semibold text-xs rounded-lg transition-colors flex items-center gap-2 cursor-pointer border shadow-sm ${
                selectedMethod === 'apk_generator'
                  ? 'bg-cyan-600 text-white border-cyan-600'
                  : 'bg-cyan-50 hover:bg-cyan-100 text-cyan-700 border-cyan-200'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>Generate APK Link</span>
            </button>

            <button
              onClick={handleDownloadWebApkGuide}
              className="px-3.5 py-2.5 font-semibold text-xs rounded-lg transition-colors flex items-center gap-2 cursor-pointer border shadow-sm bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 font-sans"
              title="Download WebAPK installation file explaining Chrome Add to Home Screen native APK installation"
            >
              <Download className="w-4 h-4" />
              <span>{copied === 'download_webapk_guide' ? 'Downloaded Guide!' : 'Download WebAPK'}</span>
            </button>
          </div>
        </div>
      </div>

      {liveAdbResult && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
            liveAdbResult.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {liveAdbResult.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          )}
          <span>{liveAdbResult.message}</span>
        </div>
      )}

      {/* Active Trigger Preference Preview Card */}
      {triggerConfig && (
        <TriggerPreferenceSelector
          config={triggerConfig}
          onOpenModal={onOpenTriggerSettings}
          variant="card"
        />
      )}

      {/* Method Selectors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Method 1: USB / MicroSD */}
        <div
          onClick={() => setSelectedMethod('usb_sd')}
          className={`p-4 rounded-xl border transition-all cursor-pointer shadow-sm ${
            selectedMethod === 'usb_sd'
              ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500/30'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
              <Usb className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-mono text-emerald-700 font-medium">Physical Media</span>
          </div>
          <h3 className="text-sm font-semibold text-slate-900 mt-3">USB Drive / MicroSD Card</h3>
          <p className="text-xs text-slate-600 mt-1">
            Plug in a FAT32 thumb drive or SD card containing setup staging files upon first power-on.
          </p>
          <div className="mt-3 text-[11px] text-slate-500 font-mono">
            Zero network required
          </div>
        </div>

        {/* Method 2: 6-Tap QR */}
        <div
          onClick={() => setSelectedMethod('qr')}
          className={`p-4 rounded-xl border transition-all cursor-pointer shadow-sm ${
            selectedMethod === 'qr'
              ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500/30'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <QrCode className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-mono text-slate-600">Optical Camera</span>
          </div>
          <h3 className="text-sm font-semibold text-slate-900 mt-3">6-Tap QR Enrollment</h3>
          <p className="text-xs text-slate-600 mt-1">
            Tap 6 times on the Welcome screen. Camera reads the provisioning payload instantly.
          </p>
          <div className="mt-3 text-[11px] text-slate-500 font-mono">
            Supported: Android 7 - 15+
          </div>
        </div>

        {/* Method 3: NFC Bump */}
        <div
          onClick={() => setSelectedMethod('nfc')}
          className={`p-4 rounded-xl border transition-all cursor-pointer shadow-sm ${
            selectedMethod === 'nfc'
              ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500/30'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center">
              <Nfc className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-mono text-purple-700 font-medium">Contactless NFC</span>
          </div>
          <h3 className="text-sm font-semibold text-slate-900 mt-3">NFC Touch Bump</h3>
          <p className="text-xs text-slate-600 mt-1">
            Touch an NFC sticker or master device against the phone&apos;s back glass to beam the config.
          </p>
          <div className="mt-3 text-[11px] text-slate-500 font-mono">
            Instant 1-second transfer
          </div>
        </div>

        {/* Method 4: Cloud Zero-Touch */}
        <div
          onClick={() => setSelectedMethod('cloud')}
          className={`p-4 rounded-xl border transition-all cursor-pointer shadow-sm ${
            selectedMethod === 'cloud'
              ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-500/30'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-cyan-100 text-cyan-700 flex items-center justify-center">
              <Cloud className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-mono text-cyan-700 font-medium">Carrier / IMEI</span>
          </div>
          <h3 className="text-sm font-semibold text-slate-900 mt-3">Cloud ZTE &amp; Knox KME</h3>
          <p className="text-xs text-slate-600 mt-1">
            Pre-registered IMEI triggers staging automatically as soon as SIM or Wi-Fi connects.
          </p>
          <div className="mt-3 text-[11px] text-slate-500 font-mono">
            Zero physical touch
          </div>
        </div>

        {/* Method 5: Generate APK Link Tool */}
        <div
          onClick={() => setSelectedMethod('apk_generator')}
          className={`p-4 rounded-xl border transition-all cursor-pointer shadow-sm ${
            selectedMethod === 'apk_generator'
              ? 'bg-cyan-50 border-cyan-500 ring-1 ring-cyan-500/30'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="w-9 h-9 rounded-lg bg-cyan-100 text-cyan-700 flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-mono text-cyan-700 font-medium">Provision Tool</span>
          </div>
          <h3 className="text-sm font-semibold text-slate-900 mt-3">Generate APK Link</h3>
          <p className="text-xs text-slate-600 mt-1">
            Build downloadable WebAPK payloads and direct links for Android&apos;s provisioning wizard.
          </p>
          <div className="mt-3 text-[11px] text-cyan-700 font-mono">
            Download .json &amp; .sh
          </div>
        </div>
      </div>

      {/* DEEP DIVE 1: USB & MICROSD PROVISIONING */}
      {selectedMethod === 'usb_sd' && (
        <div className="space-y-6">
          {/* Sub-Tabs for USB & SD Approaches */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs overflow-x-auto">
            <button
              onClick={() => setStorageType('usb_otg')}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                storageType === 'usb_otg' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Usb className="w-3.5 h-3.5" />
              <span>1. AOSP Native USB Drive Provisioning</span>
            </button>
            <button
              onClick={() => setStorageType('microsd')}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                storageType === 'microsd' ? 'bg-white text-purple-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>2. MicroSD Auto-Staging (OEM &amp; POS)</span>
            </button>
            <button
              onClick={() => setStorageType('recovery_zip')}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                storageType === 'recovery_zip' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>3. Recovery Mode Update from SD/OTG</span>
            </button>
          </div>

          {/* Sub-Option 1: AOSP Native USB OTG Drive */}
          {storageType === 'usb_otg' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-4">
                <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Usb className="w-4 h-4 text-blue-600" />
                      <span>How AOSP Native USB Provisioning Works</span>
                    </h3>
                    <button
                      onClick={() => downloadFile(usbProvisioningJson, 'android_provisioning.json')}
                      className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download JSON</span>
                    </button>
                  </div>

                  <div className="space-y-3 text-xs text-slate-600">
                    <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-[11px] shrink-0">1</span>
                      <div>
                        <strong className="text-slate-900 block">Format a standard USB Flash Drive as FAT32</strong>
                        <span>Ensure the drive has MBR partition table and standard FAT32 formatting.</span>
                      </div>
                    </div>

                    <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-[11px] shrink-0">2</span>
                      <div>
                        <strong className="text-slate-900 block">Place <code className="text-blue-700 font-mono">android_provisioning.json</code> in the drive root</strong>
                        <span>Download the configuration file on the right and copy it directly to <code className="text-slate-700">E:\android_provisioning.json</code>.</span>
                      </div>
                    </div>

                    <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-[11px] shrink-0">3</span>
                      <div>
                        <strong className="text-slate-900 block">Plug the USB Drive into the phone via USB-C OTG</strong>
                        <span>On the Welcome screen, insert the USB-C adapter. Android&apos;s native <code className="text-blue-700 font-mono">ManagedProvisioning</code> service mounts external storage, loads the directives, prompts confirmation, and suppresses the Setup Wizard.</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 text-xs text-slate-600 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>No internet, No APK sideloading, and No ADB debugging required!</span>
                  </div>
                </div>
              </div>

              {/* Code/File Preview */}
              <div className="lg:col-span-6 space-y-4">
                <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900">
                        File: <code className="font-mono text-blue-700">/android_provisioning.json</code>
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Save this file in the root directory of your USB Flash Drive
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => copyToClipboard(usbProvisioningJson, 'json')}
                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer border border-slate-200"
                      >
                        {copied === 'json' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copied === 'json' ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        onClick={() => downloadFile(usbProvisioningJson, 'android_provisioning.json')}
                        className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>

                  <pre className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 max-h-72 overflow-y-auto leading-relaxed">
                    <code>{usbProvisioningJson}</code>
                  </pre>
                </div>
              </div>
            </div>
          )}

          {/* Sub-Option 2: MicroSD Card Auto-Staging */}
          {storageType === 'microsd' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-4">
                <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <HardDrive className="w-4 h-4 text-purple-600" />
                      <span>MicroSD Auto-Staging for Logistics &amp; POS</span>
                    </h3>
                    <button
                      onClick={() => downloadFile(enterpriseSdXml, 'enterprise_config.xml')}
                      className="px-3 py-1 bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download XML</span>
                    </button>
                  </div>

                  <div className="space-y-3 text-xs text-slate-600">
                    <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="w-5 h-5 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-[11px] shrink-0">1</span>
                      <div>
                        <strong className="text-slate-900 block">Copy <code className="text-purple-700 font-mono">enterprise_config.xml</code> to SD Card</strong>
                        <span>Place this configuration in the root of any microSD card.</span>
                      </div>
                    </div>

                    <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="w-5 h-5 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-[11px] shrink-0">2</span>
                      <div>
                        <strong className="text-slate-900 block">Insert card into device tray before powering on</strong>
                        <span>OEM boot ROMs (such as Motorola, Zebra, and Panasonic) scan the SD bus upon early initialization before starting the Android user space.</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Code/File Preview */}
              <div className="lg:col-span-6 space-y-4">
                <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900">
                        File: <code className="font-mono text-purple-700">/sdcard/enterprise_config.xml</code>
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Save to root of MicroSD Card
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => copyToClipboard(enterpriseSdXml, 'xml')}
                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer border border-slate-200"
                      >
                        {copied === 'xml' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copied === 'xml' ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        onClick={() => downloadFile(enterpriseSdXml, 'enterprise_config.xml')}
                        className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-700 text-white text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>

                  <pre className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 max-h-72 overflow-y-auto leading-relaxed">
                    <code>{enterpriseSdXml}</code>
                  </pre>
                </div>
              </div>
            </div>
          )}

          {/* Sub-Option 3: Recovery Mode Flash via SD / OTG */}
          {storageType === 'recovery_zip' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-4">
                <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-emerald-600" />
                    <span>Stock / Custom Recovery: Apply Update from SD/OTG</span>
                  </h3>

                  <div className="space-y-3 text-xs text-slate-600">
                    <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-[11px] shrink-0">1</span>
                      <div>
                        <strong className="text-slate-900 block">Boot phone into Recovery Mode with Hardware Keys</strong>
                        <span>Hold <kbd className="px-1 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] text-slate-800">Power</kbd> + <kbd className="px-1 py-0.5 bg-slate-100 border border-slate-300 rounded text-[10px] text-slate-800">Volume Down</kbd> from powered-off state.</span>
                      </div>
                    </div>

                    <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-[11px] shrink-0">2</span>
                      <div>
                        <strong className="text-slate-900 block">Select &quot;Apply update from SD card&quot; or &quot;Apply from OTG&quot;</strong>
                        <span>Runs at kernel level before Android security permissions or user setup launch.</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Code/File Preview */}
              <div className="lg:col-span-6 space-y-4">
                <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900">
                        File: <code className="font-mono text-emerald-700">updater-script</code>
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Inside META-INF/com/google/android/updater-script
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => copyToClipboard(recoveryUpdaterScript, 'script')}
                        className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer border border-slate-200"
                      >
                        {copied === 'script' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copied === 'script' ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        onClick={() => downloadFile(recoveryUpdaterScript, 'updater-script.txt')}
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Script</span>
                      </button>
                    </div>
                  </div>

                  <pre className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 max-h-72 overflow-y-auto leading-relaxed">
                    <code>{recoveryUpdaterScript}</code>
                  </pre>
                </div>
              </div>
            </div>
          )}

        </div>
      )}

      {/* METHOD 2: 6-TAP QR CODE ENROLLMENT */}
      {selectedMethod === 'qr' && (
        <div className="space-y-6">
          {/* Sub-Tabs for QR Method */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs overflow-x-auto">
            <button
              onClick={() => setQrMode('oem_setup_wizard')}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                qrMode === 'oem_setup_wizard' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <QrCode className="w-3.5 h-3.5 text-emerald-600" />
              <span>1. Active OEM Setup Wizard 6-Tap QR</span>
              <span className="px-1.5 py-0.2 text-[10px] bg-emerald-50 text-emerald-700 rounded border border-emerald-200 font-mono">
                {selectedProfile.manufacturer}
              </span>
            </button>
            <button
              onClick={() => setQrMode('webapk_qr')}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                qrMode === 'webapk_qr' ? 'bg-white text-cyan-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-600" />
              <span>2. WebAPK Rapid Provisioning QR Generator</span>
              <span className="px-1.5 py-0.2 text-[10px] bg-cyan-50 text-cyan-700 rounded border border-cyan-200 font-mono">
                Auto-Mint
              </span>
            </button>
            <button
              onClick={() => setQrMode('standard_dpc')}
              className={`px-3.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                qrMode === 'standard_dpc' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              <span>3. Custom DPC &amp; Direct APK Link QR</span>
            </button>
          </div>

          {qrMode === 'oem_setup_wizard' ? (
            <OemSetupWizardQrGenerator
              selectedProfile={selectedProfile}
              triggerConfig={triggerConfig}
              wifiSsid={wifiSsid}
              wifiPassword={wifiPassword}
              onSelectProfile={onSelectProfile}
            />
          ) : qrMode === 'webapk_qr' ? (
            <WebApkQrGenerator
              selectedProfile={selectedProfile}
              wifiSsid={wifiSsid}
              wifiPassword={wifiPassword}
            />
          ) : (
            <div className="space-y-6">
              <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <QrCode className="w-4 h-4 text-emerald-600" />
                    <span>Live Android Enterprise Provisioning QR Code</span>
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    Scan with any real Android phone camera after tapping 6 times on the factory Welcome screen.
                  </p>
                </div>
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <button
                    onClick={handleExportSvgQr}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
                    title="Download scalable SVG QR code image"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export SVG QR</span>
                  </button>
                </div>
              </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Live Scannable QR Code */}
            <div className="lg:col-span-5">
              <QrCodeGenerator
                payload={provisioningPayload}
                title="Scannable Provisioning QR"
                subtitle="Encodes Wi-Fi credentials + DPC provisioning directives"
                size={260}
              />
            </div>

            {/* Right: Real-time Wi-Fi and Provisioning Controls */}
            <div className="lg:col-span-7 space-y-4">
              {/* Target App Selection: Built-in System App (ManagedProvisioning) */}
              <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-600" />
                    <span>Target App to Install (Built-in System Installer)</span>
                  </h4>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    No 3rd-Party Installer Needed
                  </span>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  Android’s built-in <code className="text-blue-700 font-mono">com.android.managedprovisioning</code> system service downloads your APK, validates its checksum, installs it silently, assigns it as Device Owner, and launches it automatically.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setDpcMode('testdpc')}
                    className={`p-3 rounded-lg border text-left cursor-pointer transition-all ${
                      dpcMode === 'testdpc'
                        ? 'bg-blue-50 border-blue-500 text-slate-900 ring-1 ring-blue-500/30'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <div className="font-semibold text-xs text-blue-700">TestDPC Reference (Standard)</div>
                    <div className="text-[11px] text-slate-600 mt-1">Google’s open-source enterprise management test agent</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDpcMode('custom_app')}
                    className={`p-3 rounded-lg border text-left cursor-pointer transition-all ${
                      dpcMode === 'custom_app'
                        ? 'bg-emerald-50 border-emerald-500 text-slate-900 ring-1 ring-emerald-500/30'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <div className="font-semibold text-xs text-emerald-700">My Custom App APK</div>
                    <div className="text-[11px] text-slate-600 mt-1">Direct APK link, silent auto-install &amp; immediate launch</div>
                  </button>
                </div>

                {dpcMode === 'custom_app' && (
                  <div className="space-y-3 pt-2 border-t border-slate-200 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] text-slate-600 block mb-1">Package Name</label>
                        <input
                          type="text"
                          value={customPackageName}
                          onChange={(e) => setCustomPackageName(e.target.value)}
                          placeholder="e.g. com.mycompany.app"
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-600 block mb-1">DeviceAdminReceiver Class</label>
                        <input
                          type="text"
                          value={customReceiverName}
                          onChange={(e) => setCustomReceiverName(e.target.value)}
                          placeholder="e.g. com.mycompany.app.DeviceAdminReceiver"
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] text-slate-600 block">Direct HTTPS APK Download URL</label>
                        <div className="flex items-center gap-1.5 text-[10px]">
                          <span className="text-slate-500">Quick Presets:</span>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomPackageName('com.afwsamples.testdpc');
                              setCustomReceiverName('com.afwsamples.testdpc.DeviceAdminReceiver');
                              setCustomDownloadUrl('https://github.com/googlesamples/android-testdpc/releases/download/v9.0.1/testdpc-9.0.1.apk');
                              setCustomChecksum('gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w=');
                            }}
                            className="text-blue-700 hover:underline cursor-pointer"
                          >
                            GitHub TestDPC v9.0.1
                          </button>
                          <span className="text-slate-400">|</span>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomPackageName('com.enterprise.powerstage.agent');
                              setCustomReceiverName('com.enterprise.powerstage.agent.PowerStageAdminReceiver');
                              setCustomDownloadUrl('https://releases.enterprise.corp/builds/powerstage-agent-release.apk');
                              setCustomChecksum('47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU');
                            }}
                            className="text-emerald-700 hover:underline cursor-pointer"
                          >
                            Enterprise Agent APK
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={customDownloadUrl}
                        onChange={(e) => setCustomDownloadUrl(e.target.value)}
                        placeholder="https://example.com/downloads/my_app.apk"
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                      />
                      <div className="flex items-center justify-between mt-1 text-[10px]">
                        <span className="text-slate-500">
                          Must be a publicly accessible direct link to your compiled .apk file over HTTPS.
                        </span>
                        {customDownloadUrl.startsWith('https://') && customDownloadUrl.toLowerCase().includes('.apk') ? (
                          <span className="text-emerald-700 font-mono font-medium flex items-center gap-1">
                            ✓ Direct HTTPS APK Valid
                          </span>
                        ) : (
                          <span className="text-amber-700 font-mono">
                            ⚠ Verify URL begins with https:// and targets .apk
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] text-slate-600 block mb-1">SHA-256 Checksum (Base64url)</label>
                      <input
                        type="text"
                        value={customChecksum}
                        onChange={(e) => setCustomChecksum(e.target.value)}
                        placeholder="e.g. gJD2YwtOiWJHkSMkkIfLRlj-quNqG1fb6v100QmzM9w="
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                      />
                      <div className="mt-1 flex items-center justify-between text-[10px] text-slate-600 font-mono">
                        <span>Terminal command to get checksum from your APK:</span>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(`sha256sum app.apk | xxd -r -p | base64 | tr '+/' '-_' | tr -d '='`, 'shasum')}
                          className="text-blue-700 hover:underline cursor-pointer"
                        >
                          {copied === 'shasum' ? 'Copied command!' : 'Copy checksum command'}
                        </button>
                      </div>
                    </div>

                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => setShowAndroidCodeGuide(!showAndroidCodeGuide)}
                        className="text-[11px] text-emerald-700 hover:text-emerald-800 flex items-center gap-1 cursor-pointer font-medium"
                      >
                        <span>{showAndroidCodeGuide ? '▼ Hide Android App Code Requirements' : '▶ What code is required inside your Android App?'}</span>
                      </button>

                      {showAndroidCodeGuide && (
                        <div className="mt-2 p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-2 font-mono">
                          <p className="text-slate-600 font-sans">
                            1. In your app’s <strong className="text-slate-900">AndroidManifest.xml</strong>, declare a <code className="text-blue-700">DeviceAdminReceiver</code>:
                          </p>
                          <pre className="p-2 rounded bg-white border border-slate-200 overflow-x-auto text-[10px] text-emerald-800">
{`<receiver
    android:name="${customReceiverName}"
    android:permission="android.permission.BIND_DEVICE_ADMIN"
    android:exported="true">
    <meta-data
        android:name="android.app.device_admin"
        android:resource="@xml/device_admin_receiver" />
    <intent-filter>
        <action android:name="android.app.action.DEVICE_ADMIN_ENABLED" />
        <action android:name="android.app.action.PROFILE_PROVISIONING_COMPLETE" />
    </intent-filter>
</receiver>`}
                          </pre>
                          <p className="text-slate-600 font-sans">
                            2. Create <strong className="text-slate-900">res/xml/device_admin_receiver.xml</strong>:
                          </p>
                          <pre className="p-2 rounded bg-white border border-slate-200 overflow-x-auto text-[10px] text-blue-800">
{`<device-admin xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-policies />
</device-admin>`}
                          </pre>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-4">
                <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-blue-600" />
                  <span>Auto-Connect Wi-Fi Configuration</span>
                </h4>
                <p className="text-xs text-slate-600">
                  The credentials below are encoded into the QR code. When the phone scans it, it connects to Wi-Fi automatically without anyone having to type passwords on the device.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-600 block mb-1">Wi-Fi Network Name (SSID)</label>
                    <input
                      type="text"
                      value={wifiSsid}
                      onChange={(e) => setWifiSsid(e.target.value)}
                      placeholder="e.g. Android_Test_Lab"
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-600 block mb-1">Wi-Fi Password (WPA2/3)</label>
                    <input
                      type="text"
                      value={wifiPassword}
                      onChange={(e) => setWifiPassword(e.target.value)}
                      placeholder="e.g. MySecretLabKey2026"
                      className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* 3 Step Walkthrough */}
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <span className="text-xs font-semibold text-slate-800 block">How to scan this on a physical phone:</span>
                  <div className="flex items-start gap-2.5 text-xs text-slate-600">
                    <span className="w-4 h-4 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">1</span>
                    <span>Power on phone to the &quot;Hi there&quot; / Welcome screen (do not press Start).</span>
                  </div>
                  <div className="flex items-start gap-2.5 text-xs text-slate-600">
                    <span className="w-4 h-4 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">2</span>
                    <span>Tap 6 times on any blank space. Camera QR scanner automatically opens.</span>
                  </div>
                  <div className="flex items-start gap-2.5 text-xs text-slate-600">
                    <span className="w-4 h-4 rounded-full bg-blue-100 text-blue-700 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">3</span>
                    <span>Point the phone at the QR code on your monitor. Setup wizard is immediately dismissed!</span>
                  </div>
                </div>
              </div>

              {/* Encoded JSON Payload Viewer */}
              <div className="p-4 rounded-xl bg-white border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-800">Encoded QR Payload (AOSP Standard)</span>
                  <code className="text-[10px] text-emerald-700 font-mono">Real-Time Reactive</code>
                </div>
                <pre className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-800 max-h-40 overflow-y-auto">
                  <code>{JSON.stringify(provisioningPayload, null, 2)}</code>
                </pre>
              </div>
            </div>
          </div>
            </div>
          )}
        </div>
      )}

      {/* METHOD 3: NFC BUMP PROVISIONING */}
      {selectedMethod === 'nfc' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-purple-700 font-semibold text-sm">
                <Nfc className="w-5 h-5" />
                <span>NFC Contactless Bump &amp; Tag Provisioning</span>
              </div>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
                Touch an NTAG215/216 NFC card or master staging phone against the back glass of the unconfigured phone. Android senses the NDEF record, pairs to Wi-Fi, and executes provisioning without requiring screen touches.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => downloadFile(nfcNdefPayload, 'nfc_provisioning.properties')}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download NDEF Payload</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 space-y-4">
              <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-3">
                <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <Radio className="w-4 h-4 text-purple-600" />
                  <span>How to Flash onto an NFC Card</span>
                </h4>
                <div className="space-y-3 text-xs text-slate-600">
                  <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-[11px] shrink-0">1</span>
                    <div>
                      <strong className="text-slate-900 block">Install NFC Tools on any Android handset</strong>
                      <span>Download free &quot;NFC Tools&quot; or &quot;NFC TagWriter by NXP&quot; from Google Play.</span>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-[11px] shrink-0">2</span>
                    <div>
                      <strong className="text-slate-900 block">Add a custom MIME Record</strong>
                      <span>Type: <code className="text-purple-700 font-mono">application/com.android.managedprovisioning</code>.</span>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="w-5 h-5 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold text-[11px] shrink-0">3</span>
                    <div>
                      <strong className="text-slate-900 block">Write payload to NTAG215 card</strong>
                      <span>Paste the properties text below and tap write. Your reusable master staging tag is ready!</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6 space-y-4">
              <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-900">
                      Payload: <code className="font-mono text-purple-700">nfc_provisioning.properties</code>
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Standard AOSP NDEF payload formatted for NFC tags
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => copyToClipboard(nfcNdefPayload, 'nfc')}
                      className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer border border-slate-200"
                    >
                      {copied === 'nfc' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied === 'nfc' ? 'Copied' : 'Copy Payload'}</span>
                    </button>
                    <button
                      onClick={() => downloadFile(nfcNdefPayload, 'nfc_provisioning.properties')}
                      className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-700 text-white text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>

                <pre className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 max-h-72 overflow-y-auto leading-relaxed">
                  <code>{nfcNdefPayload}</code>
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* METHOD 4: CLOUD ZTE / SAMSUNG KNOX */}
      {selectedMethod === 'cloud' && (
        <div className="space-y-6">
          <LiveGoogleZeroTouchPanel
            defaultDpcConfig={{
              companyName: `PowerStage ${selectedProfile.manufacturer} Ops`,
              dpcExtras: JSON.stringify(provisioningPayload, null, 2),
            }}
            onSyncDevicesToFleet={(synced) => {
              setFleetDevices((prev) => {
                const seen = new Set(prev.map((d) => `${d.imei}::${d.serial}`));
                const additions = synced.filter((d) => !seen.has(`${d.imei}::${d.serial}`));
                return [...prev, ...additions];
              });
            }}
          />

          <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-cyan-700 font-semibold text-sm">
                <Cloud className="w-5 h-5" />
                <span>Local Fleet Staging &amp; Samsung Knox Mobile Enrollment (KME)</span>
              </div>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
                Import attached USB hardware or build an offline IMEI/Serial CSV &amp; Samsung Knox KME profile JSON for portals where offline batch upload is preferred.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={handleReadLiveDeviceToFleet}
                disabled={liveAdbBusy}
                className="px-4 py-2 bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white font-semibold text-xs rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Read Connected Phone into Fleet</span>
              </button>
            </div>
          </div>

          {/* Fleet Devices Table & Whitelist Builder */}
          <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <span>Authorized Device Fleet (IMEI Whitelist)</span>
                  <span className="px-2 py-0.5 rounded-full bg-cyan-50 border border-cyan-200 text-[10px] font-mono text-cyan-700">
                    {fleetDevices.length} Devices
                  </span>
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Export this table to CSV and upload directly to Google Zero-Touch Portal or Samsung Knox Portal.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleReadLiveDeviceToFleet}
                  disabled={liveAdbBusy}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 border border-slate-300 text-xs font-medium rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Import Attached Hardware</span>
                </button>
                <button
                  onClick={handleExportFleetCsv}
                  disabled={fleetDevices.length === 0}
                  className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Fleet CSV</span>
                </button>
              </div>
            </div>

            {/* Quick Add Form */}
            <form onSubmit={handleAddCustomDevice} className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-2">
              <div className="sm:col-span-5">
                <input
                  type="text"
                  placeholder="Enter 15-digit IMEI (e.g. 864291048291028)"
                  value={newImei}
                  onChange={(e) => setNewImei(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>
              <div className="sm:col-span-4">
                <input
                  type="text"
                  placeholder="Hardware Serial (optional)"
                  value={newSerial}
                  onChange={(e) => setNewSerial(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={!newImei.trim()}
                  className="w-full py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 border border-slate-300 font-medium text-xs rounded-lg transition-colors flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Device</span>
                </button>
              </div>
            </form>

            {/* Devices Table */}
            <div className="rounded-lg border border-slate-200 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-mono text-[11px] border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">IMEI</th>
                    <th className="px-4 py-2.5">Hardware Serial</th>
                    <th className="px-4 py-2.5">Model</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono text-slate-700 bg-white">
                  {fleetDevices.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-500 font-sans">
                        No devices registered yet. Connect a handset or add an IMEI above.
                      </td>
                    </tr>
                  ) : (
                    fleetDevices.map((dev) => (
                      <tr key={dev.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-medium text-slate-900">{dev.imei}</td>
                        <td className="px-4 py-2 text-slate-600">{dev.serial}</td>
                        <td className="px-4 py-2 text-blue-700">{dev.model}</td>
                        <td className="px-4 py-2">
                          <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {dev.status}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <button
                            onClick={() => setFleetDevices(prev => prev.filter(d => d.id !== dev.id))}
                            className="text-slate-400 hover:text-rose-600 p-1 rounded transition-colors cursor-pointer"
                            title="Remove device"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Knox Profile JSON Preview */}
          <div className="p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-semibold text-slate-900">
                  Knox Mobile Enrollment (KME) Profile JSON
                </h4>
                <p className="text-[11px] text-slate-500">
                  Upload to Samsung Knox Admin Portal (Profiles &gt; Add Profile &gt; Android Enterprise)
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => copyToClipboard(knoxProfileJson, 'knox')}
                  className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer border border-slate-200"
                >
                  {copied === 'knox' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied === 'knox' ? 'Copied' : 'Copy JSON'}</span>
                </button>
                <button
                  onClick={() => downloadFile(knoxProfileJson, 'knox_profile.json')}
                  className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download JSON</span>
                </button>
              </div>
            </div>

            <pre className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 max-h-60 overflow-y-auto leading-relaxed">
              <code>{knoxProfileJson}</code>
            </pre>
          </div>
        </div>
      )}

      {/* DEEP DIVE 5: DYNAMIC APK LINK & WEBAPK GENERATOR TOOL */}
      {selectedMethod === 'apk_generator' && (
        <GenerateApkLinkTool
          selectedProfile={selectedProfile}
          wifiSsid={wifiSsid}
          wifiPassword={wifiPassword}
        />
      )}

    </div>
  );
};
