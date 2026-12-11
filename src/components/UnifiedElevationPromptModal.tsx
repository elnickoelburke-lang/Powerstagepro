/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Single Combined Permission & Bootstrap Prompt Modal
 * Asks the operator ONCE for hardware attachment, workstation elevation, and target bootstrap scope,
 * then launches the autonomous 6-phase unified mesh pipeline with zero follow-up popups.
 */

import React, { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  ShieldCheck,
  Smartphone,
  Usb,
  X,
  Zap,
} from 'lucide-react';
import type {
  BootstrapPrivilegeGoal,
  BootstrapUsbAttachMode,
  SinglePromptBootstrapConfig,
} from '../utils/singlePromptBootstrapper';

export interface UnifiedElevationPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialConfig: SinglePromptBootstrapConfig;
  isBusy?: boolean;
  onAuthorizeAndRun: (config: SinglePromptBootstrapConfig) => void;
}

const USB_MODE_OPTIONS: Array<{
  id: BootstrapUsbAttachMode;
  label: string;
  helper: string;
}> = [
  {
    id: 'auto_existing_or_adb',
    label: 'Auto-Detect Any Attached Channel (Recommended)',
    helper: 'Uses any live Host Bridge / Switchboard / USB session first, or opens USB ADB picker once if none is paired.',
  },
  {
    id: 'webusb_adb',
    label: 'USB Cable · Android ADB',
    helper: 'Prompts browser USB selector for an Android handset with USB Debugging.',
  },
  {
    id: 'apple_usbmuxd',
    label: 'USB Cable · Apple iPhone / iPad (usbmuxd)',
    helper: 'Prompts browser USB selector for Apple iOS lockdown & pairing.',
  },
  {
    id: 'webusb_fastboot',
    label: 'USB Cable · Fastboot / Bootloader',
    helper: 'Prompts browser USB selector for an Android phone in Bootloader mode.',
  },
  {
    id: 'webserial_at',
    label: 'Serial COM / AT / UART Adapter',
    helper: 'Prompts browser Serial port selector at 115200 bps.',
  },
  {
    id: 'skip_picker',
    label: 'No Hardware Picker (Race Network / Loopback Only)',
    helper: 'Checks Host Loopback 8765, Companion WebView, Switchboard WSS, and Hotspot TCP without a USB dialog.',
  },
];

const PRIVILEGE_OPTIONS: Array<{
  id: BootstrapPrivilegeGoal;
  label: string;
  helper: string;
}> = [
  {
    id: 'root_and_admin',
    label: 'Full Stack: Device Owner Admin + Probe Root + 17 Grants',
    helper: 'Enrolls Device Owner, activates Admin/Accessibility, probes su uid=0 if present, and applies full elevated permissions.',
  },
  {
    id: 'device_owner_admin',
    label: 'Enterprise Admin: Device Owner + Elevated AppOps',
    helper: 'Standard enterprise depot provisioning without probing su binaries.',
  },
  {
    id: 'elevated_adb_appops',
    label: 'Light Elevation: ADB Shell & AppOps Only',
    helper: 'Grants runtime & appops permissions while leaving Device Owner unenrolled.',
  },
];

export const UnifiedElevationPromptModal: React.FC<UnifiedElevationPromptModalProps> = ({
  isOpen,
  onClose,
  initialConfig,
  isBusy = false,
  onAuthorizeAndRun,
}) => {
  const [usbAttachMode, setUsbAttachMode] = useState<BootstrapUsbAttachMode>(
    initialConfig.usbAttachMode
  );
  const [includeHostUac, setIncludeHostUac] = useState<boolean>(initialConfig.includeHostUac);
  const [enableAdbFlags, setEnableAdbFlags] = useState<boolean>(initialConfig.enableAdbFlags);
  const [privilegeGoal, setPrivilegeGoal] = useState<BootstrapPrivilegeGoal>(
    initialConfig.privilegeGoal
  );
  const [autoExitOobe, setAutoExitOobe] = useState<boolean>(initialConfig.autoExitOobe);
  const [runFrontierAndForeman, setRunFrontierAndForeman] = useState<boolean>(
    initialConfig.runFrontierAndForeman
  );
  const [packageName, setPackageName] = useState<string>(
    initialConfig.packageName || 'com.powerstage.staging'
  );

  if (!isOpen) return null;

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    onAuthorizeAndRun({
      ...initialConfig,
      usbAttachMode,
      includeHostUac,
      enableAdbFlags,
      privilegeGoal,
      autoExitOobe,
      runFrontierAndForeman,
      packageName: packageName.trim() || 'com.powerstage.staging',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unified-elevation-prompt-title"
    >
      <form
        onSubmit={handleConfirm}
        className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="unified-elevation-prompt-title"
              className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100"
            >
              Authorize Unified Connection &amp; Elevation
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Approve once here — the mesh will pair, enable ADB, elevate rights, and bootstrap every connected tool automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authorization prompt"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 space-y-6 overflow-y-auto">
          {/* 1. Hardware & Transport Attachment */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Usb className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>1. Hardware &amp; Transport Access</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {USB_MODE_OPTIONS.map((opt) => {
                const selected = usbAttachMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setUsbAttachMode(opt.id)}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="text-xs font-semibold leading-snug">{opt.label}</div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      {opt.helper}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Target Privilege Goal */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>2. Target Privilege Level</span>
            </div>
            <div className="space-y-2">
              {PRIVILEGE_OPTIONS.map((opt) => {
                const selected = privilegeGoal === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPrivilegeGoal(opt.id)}
                    className={`w-full p-3 rounded-lg border text-left transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                      selected
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {opt.label}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {opt.helper}
                      </p>
                    </div>
                    {selected && (
                      <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Automated Bootstrap Steps */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>3. Automated Post-Handshake Steps</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <input
                  type="checkbox"
                  checked={includeHostUac}
                  onChange={(e) => setIncludeHostUac(e.target.checked)}
                  className="mt-0.5 accent-blue-600"
                />
                <span className="text-xs">
                  <strong className="block font-semibold text-slate-900 dark:text-slate-100">
                    Audit Workstation UAC Rights
                  </strong>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Checks Windows Admin / Linux udev posture on Host Bridge 8765.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <input
                  type="checkbox"
                  checked={enableAdbFlags}
                  onChange={(e) => setEnableAdbFlags(e.target.checked)}
                  className="mt-0.5 accent-blue-600"
                />
                <span className="text-xs">
                  <strong className="block font-semibold text-slate-900 dark:text-slate-100">
                    Auto-Enable USB &amp; Wi-Fi ADB
                  </strong>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Commits Developer Settings and wireless debugging flags on target.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <input
                  type="checkbox"
                  checked={autoExitOobe}
                  onChange={(e) => setAutoExitOobe(e.target.checked)}
                  className="mt-0.5 accent-blue-600"
                />
                <span className="text-xs">
                  <strong className="block font-semibold text-slate-900 dark:text-slate-100">
                    Auto-Exit Setup Wizard (OOBE)
                  </strong>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Marks device provisioned and jumps past the welcome screens.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <input
                  type="checkbox"
                  checked={runFrontierAndForeman}
                  onChange={(e) => setRunFrontierAndForeman(e.target.checked)}
                  className="mt-0.5 accent-blue-600"
                />
                <span className="text-xs">
                  <strong className="block font-semibold text-slate-900 dark:text-slate-100">
                    Verify Frontier &amp; Foreman Checks
                  </strong>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Confirms crypto seal, acoustic/optical lock-step, and health verdict.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Target Package Name */}
          <div className="space-y-1.5">
            <label
              htmlFor="bootstrap-package-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              <Smartphone className="w-3.5 h-3.5 text-slate-400" />
              <span>Companion / DPC Package ID</span>
            </label>
            <input
              id="bootstrap-package-input"
              type="text"
              value={packageName}
              onChange={(e) => setPackageName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
              placeholder="com.powerstage.staging"
            />
          </div>
        </div>

        {/* Footer CTA */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Smart failover remains active across all live lanes after launch.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{isBusy ? 'Running...' : 'Authorize & Run Everything'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
