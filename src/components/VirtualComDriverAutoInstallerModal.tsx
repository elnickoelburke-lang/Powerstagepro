/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Cable,
  Copy,
  Check,
  Download,
  AlertTriangle,
  FileCode,
  Terminal,
  Sparkles,
  X,
  HelpCircle,
  FolderArchive,
} from 'lucide-react';

interface VirtualComDriverAutoInstallerModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const VirtualComDriverAutoInstallerModal: React.FC<VirtualComDriverAutoInstallerModalProps> = ({
  isOpen,
  onClose,
  onLogTelemetry,
}) => {
  const [activeTab, setActiveTab] = useState<'bash' | 'rules' | 'libs' | 'troubleshoot'>('bash');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  if (!isOpen) return null;

  const linuxSetupScript = `#!/usr/bin/env bash
# ==============================================================================
# PowerStage Pro — Linux udev, WebUSB & Serial Permission Bootstrap
# Configures Qualcomm 9008 EDL, Fastboot, ADB, Samsung CDC, and MediaTek Preloader
# ==============================================================================
set -euo pipefail

echo "============================================================"
echo "   PowerStage Pro: Linux udev & USB Access Provisioner"
echo "============================================================"

RULES_FILE="/etc/udev/rules.d/51-powerstage-usb.rules"

sudo tee "$RULES_FILE" >/dev/null <<'EOF'
# Qualcomm HS-USB QDLoader 9008 (EDL)
SUBSYSTEM=="usb", ATTR{idVendor}=="05c6", ATTR{idProduct}=="9008", MODE="0666", GROUP="plugdev", TAG+="uaccess", ENV{ID_MM_DEVICE_IGNORE}="1"
# Google Fastboot & ADB
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", ATTR{idProduct}=="4ee0", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", ATTR{idProduct}=="4ee7", MODE="0666", GROUP="plugdev", TAG+="uaccess"
# Samsung Mobile USB / CDC / Odin
SUBSYSTEM=="usb", ATTR{idVendor}=="04e8", MODE="0666", GROUP="plugdev", TAG+="uaccess", ENV{ID_MM_DEVICE_IGNORE}="1"
# MediaTek Preloader VCOM
SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", ATTR{idProduct}=="2000", MODE="0666", GROUP="plugdev", TAG+="uaccess", ENV{ID_MM_DEVICE_IGNORE}="1"
EOF

sudo chmod 644 "$RULES_FILE"
sudo usermod -aG plugdev,dialout "$USER" 2>/dev/null || true

# Prevent ModemManager or qcserial from locking EDL / AT diagnostic ports
sudo systemctl stop ModemManager 2>/dev/null || true
sudo modprobe -r qcserial option 2>/dev/null || true
adb kill-server 2>/dev/null || true

sudo udevadm control --reload-rules
sudo udevadm trigger

echo "[SUCCESS] Linux udev & USBFS setup complete. Replug USB cable if already attached."
`;

  const udevRulesContent = `# PowerStage Pro — /etc/udev/rules.d/51-powerstage-usb.rules
# Direct WebUSB & Serial permissions for Qualcomm 9008, Fastboot, ADB, Samsung & MediaTek

SUBSYSTEM=="usb", ATTR{idVendor}=="05c6", ATTR{idProduct}=="9008", MODE="0666", GROUP="plugdev", TAG+="uaccess", ENV{ID_MM_DEVICE_IGNORE}="1"
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", ATTR{idProduct}=="4ee0", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", ATTR{idProduct}=="4ee7", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="04e8", ATTR{idProduct}=="685d", MODE="0666", GROUP="plugdev", TAG+="uaccess", ENV{ID_MM_DEVICE_IGNORE}="1"
SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", ATTR{idProduct}=="2000", MODE="0666", GROUP="plugdev", TAG+="uaccess", ENV{ID_MM_DEVICE_IGNORE}="1"
`;

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCode(label);
    setTimeout(() => setCopiedCode(null), 2000);
    onLogTelemetry?.('success', `Copied ${label.toUpperCase()} Linux script to clipboard`);
  };

  const handleDownloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onLogTelemetry?.('action', `Downloaded ${filename}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">

        {/* Modal Header */}
        <div className="p-5 sm:p-6 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200">
              <Cable className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-amber-50 text-amber-700 border border-amber-200">
                  Linux USBFS Automation
                </span>
                <span className="text-xs text-slate-500 font-mono">udev &amp; Kernel Serial Assistant</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight mt-0.5 text-slate-900">
                Linux USB Serial, udev &amp; WebUSB Assistant
              </h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Selection */}
        <div className="px-6 pt-3 flex items-center gap-2 border-b border-slate-200 bg-slate-50/70 text-xs overflow-x-auto">
          <button
            onClick={() => setActiveTab('bash')}
            className={`pb-3 px-3 font-bold border-b-2 transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'bash'
                ? 'border-amber-600 text-amber-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span>1-Click Linux Bash Script (.sh)</span>
          </button>

          <button
            onClick={() => setActiveTab('rules')}
            className={`pb-3 px-3 font-bold border-b-2 transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'rules'
                ? 'border-amber-600 text-amber-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileCode className="w-4 h-4" />
            <span>51-powerstage-usb.rules</span>
          </button>

          <button
            onClick={() => setActiveTab('libs')}
            className={`pb-3 px-3 font-bold border-b-2 transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'libs'
                ? 'border-amber-600 text-amber-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderArchive className="w-4 h-4" />
            <span>Linux USB &amp; Serial Stack</span>
          </button>

          <button
            onClick={() => setActiveTab('troubleshoot')}
            className={`pb-3 px-3 font-bold border-b-2 transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'troubleshoot'
                ? 'border-amber-600 text-amber-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
            <span>ttyUSB &amp; ModemManager Resolver</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6">

          {/* Explanation Banner */}
          <div className="p-4 rounded-2xl border flex items-start gap-3.5 bg-amber-50 border-amber-200">
            <Sparkles className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <div className="font-bold text-slate-900">
                Resolving /dev/ttyUSB*, ModemManager, and udev Locks on Linux
              </div>
              <p className="text-slate-700 leading-relaxed">
                When plugging in a Qualcomm EDL device (<code className="text-amber-800 font-mono">05C6:9008</code>) or Samsung CDC modem (<code className="text-blue-700 font-mono">04E8</code>), Linux <code className="font-mono">qcserial</code> or <code className="font-mono">ModemManager</code> may bind the interface first and block browser WebUSB claiming.
              </p>
              <p className="text-emerald-700 font-medium">
                <strong>Linux Fix:</strong> Apply the <code className="font-mono">udev</code> rules below with <code className="font-mono">ID_MM_DEVICE_IGNORE="1"</code> and unload interfering kernel serial claims when using raw WebUSB.
              </p>
            </div>
          </div>

          {/* TAB 1: Linux Bash Script */}
          {activeTab === 'bash' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                    <Terminal className="w-4 h-4 text-amber-600" />
                    <span>Run Once in Linux Terminal (bash)</span>
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Installs udev rules, grants plugdev/dialout permissions, stops ModemManager probes, and clears stale ADB daemon locks.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleCopy(linuxSetupScript, 'sh')}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedCode === 'sh' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCode === 'sh' ? 'Copied Script' : 'Copy Bash'}</span>
                  </button>

                  <button
                    onClick={() => handleDownloadFile('install-powerstage-udev.sh', linuxSetupScript)}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download .sh</span>
                  </button>
                </div>
              </div>

              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 font-mono text-[11px] text-slate-800 max-h-72 overflow-y-auto leading-relaxed select-all">
                <pre>{linuxSetupScript}</pre>
              </div>
            </div>
          )}

          {/* TAB 2: udev Rules */}
          {activeTab === 'rules' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                    <FileCode className="w-4 h-4 text-blue-600" />
                    <span>/etc/udev/rules.d/51-powerstage-usb.rules</span>
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Standard Linux udev ruleset for Qualcomm 9008, Fastboot, ADB, Samsung CDC, and MediaTek Preloader devices.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleCopy(udevRulesContent, 'rules')}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedCode === 'rules' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedCode === 'rules' ? 'Copied' : 'Copy Rules'}</span>
                  </button>

                  <button
                    onClick={() => handleDownloadFile('51-powerstage-usb.rules', udevRulesContent)}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download .rules</span>
                  </button>
                </div>
              </div>

              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 font-mono text-[11px] text-slate-800 max-h-72 overflow-y-auto leading-relaxed select-all">
                <pre>{udevRulesContent}</pre>
              </div>
            </div>
          )}

          {/* TAB 3: Linux Stack */}
          {activeTab === 'libs' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900">
                    <FolderArchive className="w-4 h-4 text-emerald-600" />
                    <span>Linux Host USB &amp; Platform Tools Packages</span>
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Recommended Debian/Ubuntu/Fedora packages for local Host Bridge and serial hardware benches.
                  </p>
                </div>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl overflow-hidden text-xs">
                <div className="p-3.5 flex items-center justify-between bg-white">
                  <div className="space-y-0.5">
                    <div className="font-mono font-bold text-slate-900">android-tools-adb / android-tools-fastboot</div>
                    <div className="text-[11px] text-slate-600">Install via <code className="font-mono">sudo apt install -y adb fastboot</code></div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    APT / DNF
                  </span>
                </div>

                <div className="p-3.5 flex items-center justify-between bg-white">
                  <div className="space-y-0.5">
                    <div className="font-mono font-bold text-slate-900">libusb-1.0-0 &amp; usbutils (lsusb)</div>
                    <div className="text-[11px] text-slate-600">Native Linux userspace USB enumeration and bulk endpoint support</div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    IN-KERNEL USBFS
                  </span>
                </div>

                <div className="p-3.5 flex items-center justify-between bg-white">
                  <div className="space-y-0.5">
                    <div className="font-mono font-bold text-slate-900">cdc_acm &amp; usbserial kernel modules</div>
                    <div className="text-[11px] text-slate-600">Built-in Linux kernel CDC/AT serial drivers (<code className="font-mono">/dev/ttyACM*</code>, <code className="font-mono">/dev/ttyUSB*</code>)</div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-50 text-blue-700 border border-blue-200">
                    LINUX KERNEL
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: Troubleshoot */}
          {activeTab === 'troubleshoot' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-2">
                <div className="flex items-center gap-2 text-rose-700 font-bold text-xs uppercase font-mono">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Symptom: Device locked on /dev/ttyUSB0 or WebUSB claim denied</span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  Check <code className="text-rose-700 font-mono">dmesg | tail -n 20</code> and <code className="text-rose-700 font-mono">fuser -v /dev/ttyUSB0</code>. Often <code className="font-mono">ModemManager</code> probes newly attached CDC/serial ports for 10+ seconds or <code className="font-mono">qcserial</code> binds Qualcomm 9008.
                </p>
              </div>

              <div className="space-y-3 text-xs">
                <div className="font-bold text-slate-900">Quick Linux Terminal Fix:</div>
                <ol className="list-decimal list-inside space-y-2 text-slate-600">
                  <li>Run the <strong>1-Click Linux Bash Script</strong> from the first tab to install udev rules and set <code className="font-mono">ID_MM_DEVICE_IGNORE=&quot;1&quot;</code>.</li>
                  <li>Stop <code className="font-mono">ModemManager</code> temporarily with <code className="font-mono">sudo systemctl stop ModemManager</code>.</li>
                  <li>For raw WebUSB EDL flashing, unload kernel serial claim with <code className="font-mono">sudo modprobe -r qcserial option</code>.</li>
                  <li>Unplug and replug USB, then connect cleanly in Chromium/Chrome.</li>
                </ol>
              </div>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-500 font-mono">
            Linux USBFS &amp; Serial Standard · Validated on Ubuntu, Debian, Fedora &amp; Arch
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
          >
            Close
          </button>
        </div>

      </div>
    </div>
  );
};
