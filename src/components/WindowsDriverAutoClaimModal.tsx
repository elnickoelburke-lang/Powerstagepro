/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  X,
  ShieldAlert,
  Download,
  Copy,
  Check,
  Terminal,
  CheckCircle2,
  RefreshCw,
  Wrench,
  AlertTriangle,
  Monitor,
} from 'lucide-react';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import {
  formatHardwarePolicyError,
  isPermissionsPolicyError,
  requestUsbDeviceSafe,
} from '../utils/hardwarePolicyGuard';

interface WindowsDriverAutoClaimModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const WindowsDriverAutoClaimModal: React.FC<WindowsDriverAutoClaimModalProps> = ({
  isOpen,
  onClose,
  onLogTelemetry,
}) => {
  const [activeTab, setActiveTab] = useState<'udev' | 'unbind' | 'bash'>('udev');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isProbingDriver, setIsProbingDriver] = useState<boolean>(false);
  const [probeResult, setProbeResult] = useState<{
    status: 'linux_ready' | 'no_device';
    activeDriver: string;
    hardwareId: string;
    vidHex: string;
    pidHex: string;
    recommendation: string;
  }>({
    status: 'no_device',
    activeDriver: 'Not probed yet — click Probe USB Device to read VID/PID',
    hardwareId: 'Awaiting WebUSB device',
    vidHex: '18D1',
    pidHex: '4EE7',
    recommendation: 'Ensure /etc/udev/rules.d/51-android.rules permits plugdev/uaccess access and host adb daemon is stopped before claiming WebUSB.',
  });

  if (!isOpen) return null;

  const generateLinuxUdevBashScript = (): string => {
    return `#!/usr/bin/env bash
# ==============================================================================
# PowerStage Pro — Linux USB Interface Diagnostic, udev Rules & Lock Cleaner
# Tested on Debian, Ubuntu, Fedora, Arch Linux
# ==============================================================================
set -euo pipefail

echo "=== 1. Stopping conflicting local adb server locks ==="
adb kill-server 2>/dev/null || true
pkill -f '[a]db.*fork-server' 2>/dev/null || true
echo "[OK] Cleared background adb daemon locks."

echo ""
echo "=== 2. Inspecting Connected Android USB Interfaces (lsusb) ==="
lsusb | grep -iE "18d1|04e8|22b8|2717|2a70|22d9|0fce|12d1|05e0|2b4c|0e8d|05c6|1782|${probeResult.vidHex.toLowerCase()}" || \\
  echo "[WARN] No matching Android USB VIDs detected by lsusb."

echo ""
echo "=== 3. Installing /etc/udev/rules.d/51-powerstage-android.rules ==="
sudo tee /etc/udev/rules.d/51-powerstage-android.rules >/dev/null <<'EOF'
# Android / Pixel / Samsung / Motorola / Xiaomi / Qualcomm / MediaTek
SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="04e8", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="22b8", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="2717", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="2a70", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="05c6", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="0e8d", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="05e0", MODE="0666", GROUP="plugdev", TAG+="uaccess"
SUBSYSTEM=="usb", ATTR{idVendor}=="${probeResult.vidHex.toLowerCase()}", MODE="0666", GROUP="plugdev", TAG+="uaccess"
EOF

sudo chmod 644 /etc/udev/rules.d/51-powerstage-android.rules
sudo udevadm control --reload-rules
sudo udevadm trigger

echo "[OK] udev rules applied. Unplug and replug USB cable if Chrome already cached the handle."
`;
  };

  const generateKernelUnbindScript = (): string => {
    return `#!/usr/bin/env bash
# ==============================================================================
# PowerStage Pro — Detach Conflicting Linux Kernel Modules for Raw WebUSB
# Clears ModemManager / cdc_acm / usbfs locks before browser WebUSB claiming
# ==============================================================================
set -euo pipefail

adb kill-server 2>/dev/null || true
sudo systemctl stop ModemManager 2>/dev/null || true
sudo modprobe -r qcserial option 2>/dev/null || true

echo "[+] USB bus topology (usb-devices):"
usb-devices | grep -iE "Vendor=|Product=|Driver=" | head -n 40 || true
echo ""
echo "[OK] Kernel serial lock checks complete. Click Connect Physical Phone in Chrome/Chromium."
`;
  };

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2500);
  };

  const handleProbeHardware = async () => {
    setIsProbingDriver(true);
    onLogTelemetry?.('action', 'Inspecting authorized browser WebUSB devices...');

    try {
      const usbApi = (navigator as any).usb;
      if (!usbApi) {
        setProbeResult((prev) => ({
          ...prev,
          status: 'no_device',
          activeDriver: 'WebUSB API unavailable in this browser (open in Chrome/Chromium full tab)',
          hardwareId: 'Unavailable',
          recommendation: 'Open this app in standalone Google Chrome or Chromium on Linux over HTTPS.',
        }));
        return;
      }

      let devices: any[] = (await usbApi.getDevices?.()) || [];
      if (devices.length === 0 && typeof usbApi.requestDevice === 'function') {
        try {
          const picked = await requestUsbDeviceSafe(usbApi, { filters: [] });
          if (picked) devices = [picked];
        } catch (pickErr: any) {
          if (isPermissionsPolicyError(pickErr) || /permissions-policy/i.test(String(pickErr?.message || ''))) {
            setProbeResult((prev) => ({
              ...prev,
              status: 'no_device',
              activeDriver: 'Blocked by Preview Permissions-Policy',
              hardwareId: 'Standalone tab or Host Bridge required',
              recommendation: formatHardwarePolicyError(pickErr, 'WebUSB'),
            }));
            onLogTelemetry?.('warn', formatHardwarePolicyError(pickErr, 'WebUSB'));
            return;
          }
        }
      }

      if (devices.length === 0) {
        setProbeResult((prev) => ({
          ...prev,
          status: 'no_device',
          activeDriver: 'No authorized WebUSB device found yet',
          hardwareId: 'Plug in phone and authorize browser USB chooser',
          recommendation: 'Run the Linux udev script if Chrome reports permission denied or interface claimed.',
        }));
        onLogTelemetry?.('warn', 'No WebUSB device authorized during hardware probe.');
        return;
      }

      const d = devices[0];
      const vid = Number(d.vendorId || 0).toString(16).toUpperCase().padStart(4, '0');
      const pid = Number(d.productId || 0).toString(16).toUpperCase().padStart(4, '0');
      const adbIfaces = (d.configuration?.interfaces || []).filter((iface: any) =>
        (iface.alternates || []).some((alt: any) => alt.interfaceClass === 255 && alt.interfaceSubclass === 66)
      );
      const hardwareId = `USB VID_${vid} & PID_${pid}${adbIfaces.length ? ` (ADB IF #${adbIfaces[0].interfaceNumber})` : ''}`;
      let claimOk = false;
      try {
        if (!d.opened) await d.open();
        if (adbIfaces.length > 0) {
          await d.claimInterface(adbIfaces[0].interfaceNumber);
          claimOk = true;
        }
      } catch {
        claimOk = false;
      }

      setProbeResult({
        status: claimOk ? 'linux_ready' : 'no_device',
        activeDriver: claimOk
          ? `USBFS Direct Access Ready (${d.productName || 'Android Device'})`
          : `USB Interface Claim Blocked (${d.productName || 'Android Device'}) — Check udev & kill adb`,
        hardwareId,
        vidHex: vid,
        pidHex: pid,
        recommendation: claimOk
          ? 'Linux udev permissions and interface claiming succeeded for browser WebUSB.'
          : 'Run "adb kill-server" and install /etc/udev/rules.d/51-powerstage-android.rules below.',
      });
      onLogTelemetry?.(
        claimOk ? 'success' : 'warn',
        `USB probe (${hardwareId}): ${claimOk ? 'WebUSB claim succeeded' : 'Claim blocked by adb/udev'}`
      );
    } finally {
      setIsProbingDriver(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-sm">
      <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-extrabold tracking-tight text-slate-900">
                Linux USB udev Rules &amp; WebUSB Claim Assistant
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Fixes Chrome WebUSB <code className="text-slate-800 bg-slate-100 px-1 rounded font-mono">SecurityError: Access Denied</code> &amp; <code className="text-slate-800 bg-slate-100 px-1 rounded font-mono">Unable to claim interface</code> on Linux.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Driver Diagnostic Bar */}
        <div className="p-4 bg-white border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <div
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  probeResult.status === 'linux_ready' ? 'bg-emerald-600' : 'bg-amber-500'
                }`}
              />
              <span className="font-mono font-bold text-slate-900 truncate">{probeResult.activeDriver}</span>
            </div>
            <div className="text-[11px] text-slate-600 pl-4.5">
              Target Hardware ID: <code className="font-mono text-indigo-700 font-semibold">{probeResult.hardwareId}</code> — {probeResult.recommendation}
            </div>
          </div>

          <button
            onClick={() => void handleProbeHardware()}
            disabled={isProbingDriver}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isProbingDriver ? 'animate-spin' : ''}`} />
            <span>Probe USB Device</span>
          </button>
        </div>

        {/* Critical Safety Banner */}
        <div className="px-6 py-3 bg-rose-50 border-b border-rose-200 text-rose-900 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>
            <strong>Important:</strong> Host <code className="font-mono bg-white px-1 rounded border border-rose-200">adb</code> daemon holds an exclusive kernel claim on ADB interfaces. Stop it with <code className="font-mono bg-white px-1 rounded border border-rose-200">adb kill-server</code> before claiming raw WebUSB in Chrome.
          </span>
        </div>

        {/* Tab Switcher */}
        <div className="flex border-b border-slate-200 bg-white px-6 pt-3 gap-2 overflow-x-auto">
          <button
            onClick={() => setActiveTab('udev')}
            className={`px-4 py-2.5 rounded-t-xl text-xs font-bold flex items-center gap-2 border-b-2 transition cursor-pointer whitespace-nowrap ${
              activeTab === 'udev'
                ? 'border-indigo-600 text-indigo-700 bg-indigo-50/50'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Monitor className="w-4 h-4" />
            <span>Method 1: Linux udev Rules (51-android.rules)</span>
          </button>

          <button
            onClick={() => setActiveTab('unbind')}
            className={`px-4 py-2.5 rounded-t-xl text-xs font-bold flex items-center gap-2 border-b-2 transition cursor-pointer whitespace-nowrap ${
              activeTab === 'unbind'
                ? 'border-indigo-600 text-indigo-700 bg-indigo-50/50'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wrench className="w-4 h-4" />
            <span>Method 2: Detach Kernel Serial / ModemManager</span>
          </button>

          <button
            onClick={() => setActiveTab('bash')}
            className={`px-4 py-2.5 rounded-t-xl text-xs font-bold flex items-center gap-2 border-b-2 transition cursor-pointer whitespace-nowrap ${
              activeTab === 'bash'
                ? 'border-indigo-600 text-indigo-700 bg-indigo-50/50'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span>Method 3: Full Linux Bash Fix (.sh)</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1 text-xs sm:text-sm bg-white">
          {activeTab === 'udev' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-950 text-xs leading-relaxed">
                <strong>Native Linux USBFS Access:</strong> Linux grants browsers direct <code className="font-mono bg-white px-1 rounded border border-emerald-200">/dev/bus/usb/*</code> permissions with a simple udev rule—no third-party drivers required.
              </div>

              <ol className="space-y-2.5 text-xs text-slate-700">
                {[
                  {
                    step: '1',
                    title: 'Kill conflicting host ADB server',
                    detail: 'Run `adb kill-server` in your Linux shell so host adb releases the USB interface.',
                  },
                  {
                    step: '2',
                    title: 'Add udev access rules',
                    detail: `Create /etc/udev/rules.d/51-powerstage-android.rules with MODE="0666", GROUP="plugdev", TAG+="uaccess" for VID ${probeResult.vidHex}.`,
                  },
                  {
                    step: '3',
                    title: 'Add user to plugdev / dialout groups',
                    detail: 'Run `sudo usermod -aG plugdev,dialout "$USER"` so non-root Chrome processes can open USB and ttyACM/ttyUSB endpoints.',
                  },
                  {
                    step: '4',
                    title: 'Reload udev & reconnect',
                    detail: 'Run `sudo udevadm control --reload-rules && sudo udevadm trigger`, replug USB cable, and click Connect Physical Phone.',
                  },
                ].map((item) => (
                  <li key={item.step} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-3">
                    <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white font-mono font-bold text-xs flex items-center justify-center shrink-0">
                      {item.step}
                    </span>
                    <div>
                      <div className="font-bold text-slate-900">{item.title}</div>
                      <div className="text-slate-600 mt-0.5 leading-relaxed">{item.detail}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {activeTab === 'unbind' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-950 text-xs leading-relaxed">
                Linux distributions running <code className="font-mono bg-white px-1 rounded border border-indigo-200">ModemManager</code> or <code className="font-mono bg-white px-1 rounded border border-indigo-200">qcserial</code> may claim Qualcomm/CDC diagnostic interfaces automatically.
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Linux Kernel Unbind &amp; Topology Script:</span>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleCopy(generateKernelUnbindScript(), 'kernel_unbind')}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-mono flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'kernel_unbind' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>Copy Bash</span>
                  </button>
                  <button
                    onClick={() => downloadBlob(generateKernelUnbindScript(), 'powerstage-linux-usb-unbind.sh', 'text/x-shellscript')}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download .sh</span>
                  </button>
                </div>
              </div>

              <pre className="p-4 rounded-2xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-60 leading-relaxed select-text">
                {generateKernelUnbindScript()}
              </pre>
            </div>
          )}

          {activeTab === 'bash' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 text-slate-800 text-xs leading-relaxed">
                Run this Linux Bash script to clear conflicting <code className="font-mono bg-white px-1 rounded border border-slate-200">adb</code> locks, inspect attached Android USB descriptors via <code className="font-mono">lsusb</code>, and install <code className="font-mono">/etc/udev/rules.d/51-powerstage-android.rules</code>.
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Linux Bash USB Diagnostic &amp; udev Installer (.sh):</span>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleCopy(generateLinuxUdevBashScript(), 'linux_bash')}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-mono flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'linux_bash' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>Copy Bash</span>
                  </button>
                  <button
                    onClick={() => downloadBlob(generateLinuxUdevBashScript(), 'powerstage-linux-usb-check.sh', 'text/x-shellscript')}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download .sh</span>
                  </button>
                </div>
              </div>

              <pre className="p-4 rounded-2xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 overflow-x-auto max-h-60 leading-relaxed select-text">
                {generateLinuxUdevBashScript()}
              </pre>

              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Once udev rules are active, both Chrome WebUSB and native Linux <code className="font-mono">adb</code> work cleanly (just not claiming the interface simultaneously).
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <span className="text-xs text-slate-500">
            Note: Linux udev &amp; kernel module changes must be applied on the Linux host workstation.
          </span>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-xs cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
