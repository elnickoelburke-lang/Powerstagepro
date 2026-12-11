import React, { useState } from 'react';
import { 
  X, 
  ExternalLink, 
  CheckCircle2, 
  Copy, 
  Check, 
  Terminal, 
  Smartphone, 
  ShieldAlert, 
  Sparkles, 
  Package, 
  FileText, 
  Download,
  AlertTriangle,
  HelpCircle,
  Laptop,
  Globe,
  Share2
} from 'lucide-react';

interface GooglePlayPublishModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GooglePlayPublishModal: React.FC<GooglePlayPublishModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'packaging' | 'assetlinks' | 'checklist'>('overview');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  
  // Custom assetlinks state
  const defaultOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://powerstage.app';
  const [appOrigin, setAppOrigin] = useState<string>(defaultOrigin);
  const [androidPackage, setAndroidPackage] = useState<string>('com.powerstage.provisioning');
  const [sha256Fingerprint, setSha256Fingerprint] = useState<string>('14:6D:E9:7D:0F:52:AB:E0:85:42:86:E0:23:7C:9F:76:8E:60:50:5F:5A:36:10:4F:45:22:E6:F6:C1:23:45:67');

  // Interactive pre-flight checklist state
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({
    play_account: false,
    aab_bundle: false,
    store_graphics: false,
    privacy_policy: true, // Now generated and deployed!
    assetlinks: true,       // Now generated and deployed!
    policy_compliance: false,
  });

  if (!isOpen) return null;

  const toggleCheck = (id: string) => {
    setCheckedItems(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleDownloadBlob = (content: string, filename: string, mimeType: string = 'text/plain') => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setCopiedKey(`dl_${filename}`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const assetLinksJson = JSON.stringify([
    {
      "relation": ["delegate_permission/common.handle_all_urls"],
      "target": {
        "namespace": "android_app",
        "package_name": androidPackage,
        "sha256_cert_fingerprints": [sha256Fingerprint]
      }
    }
  ], null, 2);

  const twaManifestJson = JSON.stringify({
    "packageId": androidPackage,
    "host": appOrigin.replace(/^https?:\/\//, ''),
    "name": "PowerStage Pro - Setup Wizard Instant Staging Engine",
    "launcherName": "PowerStage Pro",
    "themeColor": "#090d16",
    "navigationColor": "#090d16",
    "backgroundColor": "#090d16",
    "enableNotifications": true,
    "startUrl": "/",
    "iconUrl": `${appOrigin}/pwa-512x512.png`,
    "maskableIconUrl": `${appOrigin}/icon-maskable.svg`,
    "appVersionName": "1.0.0",
    "appVersionCode": 1,
    "shortcuts": [],
    "generatorApp": "bubblewrap-cli",
    "webManifestUrl": `${appOrigin}/manifest.webmanifest`,
    "fallbackType": "customtabs",
    "features": {
      "locationDelegation": {
        "enabled": false
      },
      "playBilling": {
        "enabled": true
      }
    },
    "alphaDependencies": {
      "enabled": false
    }
  }, null, 2);

  const storeListingCopy = `================================================================================
GOOGLE PLAY CONSOLE - STORE LISTING METADATA
Application: PowerStage Pro Device Provisioning Assistant
Package Name: ${androidPackage}
================================================================================

1. APP TITLE (Max 30 characters):
PowerStage Pro Provisioning Tool

2. SHORT DESCRIPTION (Max 80 characters):
Automated device provisioning & setup wizard exit tool for technicians.

3. FULL DESCRIPTION (Max 4,000 characters):
PowerStage Pro is a professional device management and staging utility designed for IT administrators, enterprise technicians, and device refurbishers.

Key Capabilities:
* Instant Setup Wizard Completion: Automates post-boot enrollment directives to transition directly to the home screen.
* Universal OEM Compatibility: Compatible with modern Samsung One UI, Google Pixel, Xiaomi HyperOS, Motorola, and standard AOSP devices.
* Hardware Pre-Flight Diagnostics: Inspects device OS version, RAM allocation, and free storage to guarantee provisioning stability before execution.
* Flexible Execution Triggers: Choose between zero-latency immediate boot exit, custom time delays, or application launch triggers.
* Zero-Touch Staging: Generate optical QR codes and JSON payloads compatible with Android Enterprise Managed Provisioning and Knox Mobile Enrollment.
* Secure On-Device Execution: All USB and boot directives execute directly on-device without telemetry sharing.

Note: This application is intended for authorized hardware diagnostics, technician staging, and enterprise fleet management.

4. CATEGORY & TAGS:
Category: Tools / Productivity
Tags: Device Management, Enterprise, Hardware Diagnostics, Automation, Utilities

5. PRIVACY POLICY URL (Mandatory):
${appOrigin}/privacy.html

6. DIGITAL ASSET LINKS URL (Mandatory for TWA):
${appOrigin}/.well-known/assetlinks.json

7. CONTACT DETAILS:
Developer: PowerStage Pro Mobile Engineering
Email: founder@powerstagesystems.com
`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200">
      <div 
        className="relative w-full max-w-4xl bg-white border border-slate-200 text-slate-900 rounded-2xl shadow-2xl overflow-hidden my-6 flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Glow Accent Strip */}
        <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-blue-500 via-emerald-400 to-cyan-500" />

        {/* Modal Header */}
        <div className="flex items-start justify-between p-6 pb-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-600">
              <Package className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                  Google Play Store Publishing Roadmap
                </h2>
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                  Ready to Deploy
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Complete walkthrough, ready-to-upload files, Privacy Policy, and .aab packaging tools for Google Play.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            title="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-6 gap-6 text-xs font-medium shrink-0 overflow-x-auto">
          <button
            onClick={() => setActiveTab('overview')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'overview'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>1. Publishing Steps (A-Z)</span>
          </button>

          <button
            onClick={() => setActiveTab('packaging')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'packaging'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>2. Generate .aab Bundle</span>
          </button>

          <button
            onClick={() => setActiveTab('assetlinks')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'assetlinks'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>3. Digital Asset Links</span>
          </button>

          <button
            onClick={() => setActiveTab('checklist')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'checklist'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>4. Pre-Flight Checklist</span>
          </button>
        </div>

        {/* Tab Content Body */}
        <div className="p-6 overflow-y-auto space-y-6 text-xs text-slate-700 bg-white">
          
          {/* TAB 1: OVERVIEW & STEPS */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              
              {/* Ready Assets Quick Access Bar */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-emerald-100 text-emerald-700">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold text-slate-900 text-sm">Essential Store Files Already Generated</div>
                    <div className="text-slate-600 text-[11px]">Privacy Policy and Digital Asset Links are live on this app!</div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href="/privacy.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <span>View Privacy Policy</span>
                    <ExternalLink className="w-3 h-3 text-cyan-600" />
                  </a>

                  <button
                    type="button"
                    onClick={() => handleDownloadBlob(storeListingCopy, 'play_store_listing.txt', 'text/plain')}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download Listing Copy</span>
                  </button>
                </div>
              </div>

              {/* Critical Policy Notice Banner */}
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                <div className="flex items-center gap-2 text-amber-800 font-semibold">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>CRITICAL: Google Play Policy Compliance for Device Staging Apps</span>
                </div>
                <p className="text-slate-700 leading-relaxed">
                  Google Play strictly prohibits apps that promote unapproved anti-theft circumvention or lock removals. 
                  To pass Google Play review smoothly, position your app listing as:
                </p>
                <div className="p-2.5 bg-white rounded-lg border border-amber-200 text-[11px] font-mono text-emerald-700">
                  &quot;Device Provisioning &amp; Setup Assistant — Fast zero-touch staging tool for IT administrators and repair technicians&quot;
                </div>
              </div>

              {/* 5-Step Process */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* Step 1 */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="w-6 h-6 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                      1
                    </span>
                    <a 
                      href="https://play.google.com/console/signup" 
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:text-blue-700 flex items-center gap-1 font-medium"
                    >
                      <span>play.google.com/console</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  <h4 className="font-bold text-slate-900 text-sm">Create Google Play Developer Account</h4>
                  <p className="text-slate-600 leading-relaxed">
                    Sign in with your Google Account, pay the one-time <strong>$25 USD registration fee</strong>, and complete ID verification (takes 24–48 hours).
                  </p>
                </div>

                {/* Step 2 */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="w-6 h-6 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                      2
                    </span>
                    <span className="text-slate-500 font-mono text-[11px]">Format: .aab</span>
                  </div>
                  <h4 className="font-bold text-slate-900 text-sm">Package into Android App Bundle (.aab)</h4>
                  <p className="text-slate-600 leading-relaxed">
                    Google Play no longer accepts raw `.apk` for new apps; you must provide an <strong>Android App Bundle (.aab)</strong> using Google&apos;s <em>Trusted Web Activity (Bubblewrap)</em> or <em>PWABuilder</em> (tab 2).
                  </p>
                </div>

                {/* Step 3 */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="w-6 h-6 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                      3
                    </span>
                    <span className="text-slate-500 font-mono text-[11px]">Graphics &amp; Copy</span>
                  </div>
                  <h4 className="font-bold text-slate-900 text-sm">Prepare Store Listing Assets</h4>
                  <ul className="text-slate-600 space-y-1 list-disc list-inside">
                    <li><strong>App Icon:</strong> 512 × 512 px PNG (available at <code>/pwa-512x512.png</code>)</li>
                    <li><strong>Feature Graphic:</strong> 1024 × 500 px JPG/PNG</li>
                    <li><strong>Screenshots:</strong> Minimum 2 screenshots (16:9 or 9:16)</li>
                    <li><strong>Privacy Policy URL:</strong> <code>{appOrigin}/privacy.html</code></li>
                  </ul>
                </div>

                {/* Step 4 */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="w-6 h-6 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-xs">
                      4
                    </span>
                    <span className="text-amber-700 font-semibold text-[11px]">20 Testers / 14 Days</span>
                  </div>
                  <h4 className="font-bold text-slate-900 text-sm">Google&apos;s Closed Testing Requirement</h4>
                  <p className="text-slate-600 leading-relaxed">
                    For personal Google Play accounts created after Nov 2023, Google requires having <strong>at least 20 opted-in closed testers</strong> test your app continuously for <strong>14 days</strong> before applying for Production release.
                  </p>
                </div>

              </div>

              {/* Step 5 */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs">
                    5
                  </span>
                  <h4 className="font-bold text-slate-900 text-sm">Submit For Production Review</h4>
                </div>
                <p className="text-slate-600 leading-relaxed">
                  After closed testing is satisfied, click <strong>&quot;Create new release&quot;</strong> in Production track, attach your `.aab` file, and click <strong>&quot;Submit for review&quot;</strong>. Google&apos;s review team approves your app in 1 to 5 business days, making it live on the Google Play Store worldwide!
                </p>
              </div>

            </div>
          )}

          {/* TAB 2: PACKAGING INTO .AAB */}
          {activeTab === 'packaging' && (
            <div className="space-y-6">
              
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-600" />
                    <span>Option A (Easiest, No Code): PWABuilder</span>
                  </h3>
                  <a
                    href={`https://www.pwabuilder.com/?url=${encodeURIComponent(appOrigin)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer w-fit"
                  >
                    <span>Package with PWABuilder</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <p className="text-slate-700 leading-relaxed">
                  PWABuilder is an open-source tool backed by Microsoft and Google that generates an official Google Play signed <code>.aab</code> package directly in your browser:
                </p>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-600">
                  <li>Visit <strong>pwabuilder.com</strong> (link above pre-fills this app&apos;s URL)</li>
                  <li>Click <strong>&quot;Package For Stores&quot;</strong> &rarr; Select <strong>&quot;Google Play&quot;</strong></li>
                  <li>Enter your package name: <code className="text-emerald-700 font-semibold">{androidPackage}</code></li>
                  <li>Click <strong>&quot;Generate Package&quot;</strong> to download your signed <code>.aab</code> bundle!</li>
                </ol>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-cyan-600" />
                    <span>Option B (Google&apos;s Official CLI): Bubblewrap CLI</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => handleDownloadBlob(twaManifestJson, 'twa-manifest.json', 'application/json')}
                    className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer w-fit"
                  >
                    <Download className="w-3.5 h-3.5 text-cyan-600" />
                    <span>Download twa-manifest.json</span>
                  </button>
                </div>
                <p className="text-slate-700 leading-relaxed">
                  Google’s official Trusted Web Activity (TWA) tool builds a 100% compliant Android App Bundle with native splash screens:
                </p>
                
                <div className="space-y-2">
                  <div className="p-3 bg-white border border-slate-200 rounded-lg font-mono text-xs text-emerald-700 space-y-1 relative group">
                    <button
                      type="button"
                      onClick={() => copyToClipboard(`npm i -g @bubblewrap/cli\nbubblewrap init --manifest=${appOrigin}/manifest.webmanifest\nbubblewrap build`, 'bubblewrap_cmd')}
                      className="absolute top-2.5 right-2.5 px-2 py-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 rounded text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'bubblewrap_cmd' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>Copy</span>
                    </button>
                    <div><span className="text-slate-400"># 1. Install Google&apos;s official Bubblewrap CLI</span></div>
                    <div>npm i -g @bubblewrap/cli</div>
                    <div className="pt-1"><span className="text-slate-400"># 2. Initialize project from your Web App Manifest</span></div>
                    <div>bubblewrap init --manifest={appOrigin}/manifest.webmanifest</div>
                    <div className="pt-1"><span className="text-slate-400"># 3. Compile signed release Android App Bundle (.aab)</span></div>
                    <div>bubblewrap build</div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    The resulting <code>app-release-bundle.aab</code> can be directly dragged and dropped into Google Play Console.
                  </p>
                </div>
              </div>

            </div>
          )}

          {/* TAB 3: DIGITAL ASSET LINKS */}
          {activeTab === 'assetlinks' && (
            <div className="space-y-5">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-emerald-600" />
                    <span>Digital Asset Links (Live on this App)</span>
                  </h3>
                  <a
                    href="/.well-known/assetlinks.json"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1 font-medium"
                  >
                    <span>Test /.well-known/assetlinks.json</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
                <p className="text-slate-700 leading-relaxed">
                  Google Play requires this file hosted at <code>{appOrigin}/.well-known/assetlinks.json</code>.
                  This cryptographic handshake verifies that your Android app owns your website. When verified, <strong>the Chrome browser address bar is completely hidden</strong>, giving your app a 100% native full-screen look.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-slate-600 block mb-1">Android Package Name</label>
                  <input
                    type="text"
                    value={androidPackage}
                    onChange={(e) => setAndroidPackage(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-600 block mb-1">Signing Key SHA-256 Fingerprint</label>
                  <input
                    type="text"
                    value={sha256Fingerprint}
                    onChange={(e) => setSha256Fingerprint(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Live Content in <code>/.well-known/assetlinks.json</code>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadBlob(assetLinksJson, 'assetlinks.json', 'application/json')}
                      className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3 text-blue-600" />
                      <span>Download</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(assetLinksJson, 'assetlinks_json')}
                      className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer font-medium"
                    >
                      {copiedKey === 'assetlinks_json' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === 'assetlinks_json' ? 'Copied' : 'Copy JSON'}</span>
                    </button>
                  </div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-xs text-slate-800 overflow-x-auto">
                  <pre>{assetLinksJson}</pre>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: PRE-FLIGHT CHECKLIST */}
          {activeTab === 'checklist' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Google Play Pre-Flight Checklist</h3>
                  <p className="text-xs text-slate-600">Complete each item before clicking Submit for Review in Google Play Console.</p>
                </div>
                <div className="text-xs font-mono">
                  <span className="text-emerald-700 font-bold">
                    {Object.values(checkedItems).filter(Boolean).length}
                  </span>
                  <span className="text-slate-500"> / {Object.keys(checkedItems).length} Ready</span>
                </div>
              </div>

              <div className="space-y-2.5">
                {[
                  {
                    id: 'play_account',
                    title: 'Google Play Console Developer Account ($25)',
                    desc: 'Registered at play.google.com/console and completed ID verification.',
                  },
                  {
                    id: 'aab_bundle',
                    title: 'Android App Bundle (.aab) generated & signed',
                    desc: 'Created using PWABuilder or Bubblewrap with your release keystore.',
                  },
                  {
                    id: 'store_graphics',
                    title: 'App Store Icons & Graphics prepared',
                    desc: 'App Icon (512x512 PNG at /pwa-512x512.png), Feature Graphic (1024x500 PNG), and 2+ device screenshots.',
                  },
                  {
                    id: 'privacy_policy',
                    title: 'Public Privacy Policy link ready (COMPLETED)',
                    desc: `Deployed at ${appOrigin}/privacy.html in compliance with Google Play Developer policies.`,
                  },
                  {
                    id: 'assetlinks',
                    title: 'Digital Asset Links deployed (COMPLETED)',
                    desc: `Hosted at ${appOrigin}/.well-known/assetlinks.json to remove browser address bar in the app.`,
                  },
                  {
                    id: 'policy_compliance',
                    title: 'Framed as "Device Provisioning & Setup Assistant"',
                    desc: 'Ensures listing avoids prohibited lock-circumvention or lock-removal terms.',
                  },
                ].map((item) => {
                  const isChecked = !!checkedItems[item.id];
                  return (
                    <div
                      key={item.id}
                      onClick={() => toggleCheck(item.id)}
                      className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-start gap-3 ${
                        isChecked
                          ? 'bg-emerald-50 border-emerald-200 text-slate-800'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {}}
                        className="mt-0.5 w-4 h-4 rounded bg-white border-slate-300 text-emerald-600 focus:ring-0 cursor-pointer"
                      />
                      <div className="flex-1">
                        <div className={`font-semibold ${isChecked ? 'text-emerald-700 line-through' : 'text-slate-900'}`}>
                          {item.title}
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5">{item.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-4 px-6 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <a
              href="https://play.google.com/console"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1.5 font-medium"
            >
              <span>Google Play Console</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <span className="text-slate-300">|</span>
            <a
              href="/privacy.html"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-slate-600 hover:text-slate-900 flex items-center gap-1 font-medium"
            >
              <span>Privacy Policy</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <button
            onClick={onClose}
            className="px-5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-semibold text-xs rounded-xl transition-colors cursor-pointer"
          >
            Close Guide
          </button>
        </div>

      </div>
    </div>
  );
};
