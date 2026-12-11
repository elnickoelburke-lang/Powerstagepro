/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Terminal,
  Copy,
  Check,
  X,
  Usb,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import {
  formatHardwarePolicyError,
  requestUsbDeviceSafe,
} from '../utils/hardwarePolicyGuard';

interface AdbConflictAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AdbConflictAssistantModal: React.FC<AdbConflictAssistantModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verifyStatus, setVerifyStatus] = useState<string | null>(null);
  const [verifyOk, setVerifyOk] = useState<boolean>(false);

  if (!isOpen) return null;

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCmd(id);
    setTimeout(() => setCopiedCmd(null), 2000);
  };

  const handleVerifyWebUsb = async () => {
    setIsVerifying(true);
    setVerifyOk(false);
    setVerifyStatus('Inspecting browser WebUSB subsystem for authorized endpoints...');

    try {
      const usbApi = (navigator as any).usb;
      if (!usbApi) {
        setVerifyStatus('[HARDWARE REQUIRED] WebUSB API is unavailable in this browser context. Use Chromium over HTTPS or localhost.');
        return;
      }

      let devices: any[] = await usbApi.getDevices();
      if (devices.length === 0) {
        const picked = await requestUsbDeviceSafe(usbApi, {
          filters: [
            { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 },
            { classCode: 0xff, subclassCode: 0x42, protocolCode: 0x03 },
          ],
        });
        if (picked) devices = [picked];
      }

      if (devices.length === 0) {
        setVerifyStatus('[HARDWARE REQUIRED] No authorized Android WebUSB device detected. Connect device via USB and stop host adb server.');
        return;
      }

      const dev = devices[0];
      const vid = dev.vendorId.toString(16).padStart(4, '0').toUpperCase();
      const pid = dev.productId.toString(16).padStart(4, '0').toUpperCase();
      setVerifyOk(true);
      setVerifyStatus(`Live USB interface authorized: ${dev.productName || 'Android Device'} (VID:${vid} PID:${pid})`);
    } catch (err: any) {
      setVerifyStatus(`[USB ACCESS NOTE] ${formatHardwarePolicyError(err, 'WebUSB')}`);
    } finally {
      setIsVerifying(false);
    }
  };

  const linuxUdevCmd =
    'sudo usermod -aG plugdev,dialout "$USER" && sudo udevadm control --reload-rules && sudo udevadm trigger';
  const linuxDetachCmd = 'sudo modprobe -r cdc_acm 2>/dev/null || true; adb kill-server';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl p-6 sm:p-8 border border-slate-200 bg-white text-slate-900 shadow-2xl my-8 space-y-6">

        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-1.5 text-amber-700 text-xs font-semibold mb-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Linux USB &amp; udev Claim Assistant</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Resolve Host ADB &amp; WebUSB Conflicts
            </h2>
            <p className="text-xs sm:text-sm mt-1 max-w-xl text-slate-600">
              When host tools (system adb daemon, Android Studio, or kernel cdc_acm) hold the USB interface, Chromium WebUSB cannot claim it exclusively.
            </p>
          </div>

          <button
            onClick={onClose}
            aria-label="Close conflict assistant"
            className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step 1: Release Host ADB Lock */}
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Terminal className="w-4 h-4 text-blue-600" />
              <span>Step 1: Release Linux Host ADB &amp; Kernel Lock</span>
            </span>
            <span className="text-[11px] font-mono text-slate-500">Linux Bash</span>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            Stop the background ADB daemon (and optionally detach <code className="font-mono text-slate-800">cdc_acm</code> for Download/BootROM modes):
          </p>

          <div className="flex items-center justify-between gap-2 p-2.5 bg-white rounded-lg border border-slate-200 font-mono text-xs text-slate-900">
            <code className="overflow-x-auto">{linuxDetachCmd}</code>
            <button
              onClick={() => handleCopy(linuxDetachCmd, 'adb-kill')}
              className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-sans transition-colors flex items-center gap-1 cursor-pointer shrink-0"
            >
              {copiedCmd === 'adb-kill' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCmd === 'adb-kill' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        {/* Step 2: Linux udev & Group Permissions */}
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900">
              Step 2: Ensure Linux plugdev / dialout udev Permissions
            </span>
            <span className="text-[11px] font-mono text-slate-500">/etc/udev/rules.d</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Verify your Linux user belongs to <code className="font-mono text-slate-800">plugdev</code> and <code className="font-mono text-slate-800">dialout</code>, then reload udev rules and replug the USB cable:
          </p>
          <div className="flex items-center justify-between gap-2 p-2.5 bg-white rounded-lg border border-slate-200 font-mono text-xs text-slate-900">
            <code className="overflow-x-auto">{linuxUdevCmd}</code>
            <button
              onClick={() => handleCopy(linuxUdevCmd, 'udev-reload')}
              className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-sans transition-colors flex items-center gap-1 cursor-pointer shrink-0"
            >
              {copiedCmd === 'udev-reload' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCmd === 'udev-reload' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        {/* Verify Port Availability Action */}
        <div className="pt-3 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-slate-200">
          <div className={`text-xs font-mono ${verifyOk ? 'text-emerald-700' : 'text-amber-700'}`}>
            {verifyStatus && <span>{verifyStatus}</span>}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleVerifyWebUsb}
              disabled={isVerifying}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              {isVerifying ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Usb className="w-3.5 h-3.5" />}
              <span>{isVerifying ? 'Checking...' : 'Test WebUSB Claim'}</span>
            </button>
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
