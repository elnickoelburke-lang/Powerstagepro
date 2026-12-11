/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  Sliders, 
  Sparkles, 
  CheckCircle2, 
  Send, 
  Zap, 
  Monitor, 
  Clock, 
  Eye, 
  Volume2, 
  X, 
  Check, 
  Copy,
  Layers,
  RotateCcw,
  ShieldCheck,
  AlertTriangle
} from 'lucide-react';
import { OEMProfile } from '../types';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';

interface FleetSettingsStandardizerModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const FleetSettingsStandardizerModal: React.FC<FleetSettingsStandardizerModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry
}) => {
  const [screenTimeout, setScreenTimeout] = useState<number>(600000); // 10 minutes
  const [stayOnUsb, setStayOnUsb] = useState<boolean>(true);
  const [animationScale, setAnimationScale] = useState<number>(0.5); // 0.5x snappy animations
  const [displayDensityDpi, setDisplayDensityDpi] = useState<number>(420);
  const [autoNtpTime, setAutoNtpTime] = useState<boolean>(true);
  const [disableKeyguardLock, setDisableKeyguardLock] = useState<boolean>(true);
  const [loudspeakerVolume, setLoudspeakerVolume] = useState<number>(85); // 85% volume for retail/warehouse
  const [blockUnknownSources, setBlockUnknownSources] = useState<boolean>(true);
  const [restrictOverlays, setRestrictOverlays] = useState<boolean>(true);
  const [disableAdbAfterStage, setDisableAdbAfterStage] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [applyResult, setApplyResult] = useState<{ ok: boolean; message: string } | null>(null);

  if (!isOpen) return null;

  const handleApplySettings = async () => {
    setIsApplying(true);
    setApplyResult(null);

    const cmds = [
      `settings put global window_animation_scale ${animationScale}`,
      `settings put global transition_animation_scale ${animationScale}`,
      `settings put global animator_duration_scale ${animationScale}`,
      `wm density ${displayDensityDpi}`,
      `settings put system screen_off_timeout ${screenTimeout}`,
      `svc power stayon ${stayOnUsb ? 'usb' : 'false'}`,
      `settings put global auto_time ${autoNtpTime ? '1' : '0'}`,
      `settings put global auto_time_zone ${autoNtpTime ? '1' : '0'}`,
      disableKeyguardLock ? 'wm dismiss-keyguard' : '',
      blockUnknownSources ? 'settings put secure install_non_market_apps 0' : '',
      restrictOverlays ? 'appops set android SYSTEM_ALERT_WINDOW ignore' : '',
      disableAdbAfterStage ? 'settings put global adb_enabled 0' : ''
    ].filter(Boolean);

    const fullCmd = cmds.join(' && ');
    onLogTelemetry?.('action', `Executing live fleet UX & hardening commands on ${selectedProfile.name}`, fullCmd);

    const res = await executeLiveAdbShell(fullCmd);
    setIsApplying(false);

    if (!res.ok) {
      const msg = res.error || 'ADB settings execution failed';
      setApplyResult({ ok: false, message: `[${res.transport}] ${msg}` });
      onLogTelemetry?.('warn', `Settings injection failed (${res.transport}): ${msg}`);
      return;
    }

    setApplyResult({
      ok: true,
      message: `[${res.transport}] Applied ${cmds.length} AOSP system/hardening settings (${animationScale}x anim, ${displayDensityDpi} DPI).`,
    });
    onLogTelemetry?.('success', `Fleet settings standardized cleanly via ${res.transport}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-200">
      <div className="relative w-full max-w-3xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        
        {/* Header */}
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-purple-50 border border-purple-200 text-purple-600 flex items-center justify-center">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase font-mono bg-purple-100 text-purple-700 border border-purple-200">
                  Fleet UX Calibration
                </span>
                <span className="text-xs text-slate-500 font-mono">1-Click System Tuning</span>
              </div>
              <h2 className="text-xl font-bold tracking-tight mt-0.5 text-slate-900">
                Fleet UX &amp; System Settings Standardizer
              </h2>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 bg-white">

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            
            {/* Animation Speedup */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-600" />
                  <span>UI Animation Speedup</span>
                </span>
                <span className="text-amber-700 font-mono font-bold">{animationScale}x Speed</span>
              </div>
              <p className="text-slate-600 text-[11px]">
                Reduces window and transition animations to 0.5x, making the phone feel twice as snappy to retail buyers and warehouse operators.
              </p>
              <div className="flex items-center gap-2 pt-1">
                {[0.25, 0.5, 1.0].map(scale => (
                  <button
                    key={scale}
                    onClick={() => setAnimationScale(scale)}
                    className={`flex-1 py-1.5 rounded-xl font-bold font-mono text-[11px] border transition cursor-pointer ${
                      animationScale === scale
                        ? 'bg-amber-600 text-white border-amber-600 shadow'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {scale}x
                  </button>
                ))}
              </div>
            </div>

            {/* Display Density DPI */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-cyan-600" />
                  <span>Display Density DPI Override</span>
                </span>
                <span className="text-cyan-700 font-mono font-bold">{displayDensityDpi} DPI</span>
              </div>
              <p className="text-slate-600 text-[11px]">
                Standardizes UI scale across different screen sizes using <code className="text-cyan-700 font-semibold">wm density</code>.
              </p>
              <div className="flex items-center gap-2 pt-1">
                {[380, 420, 480].map(dpi => (
                  <button
                    key={dpi}
                    onClick={() => setDisplayDensityDpi(dpi)}
                    className={`flex-1 py-1.5 rounded-xl font-bold font-mono text-[11px] border transition cursor-pointer ${
                      displayDensityDpi === dpi
                        ? 'bg-cyan-600 text-white border-cyan-600 shadow'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {dpi} DPI
                  </button>
                ))}
              </div>
            </div>

            {/* Screen Sleep & Stay Awake */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-purple-600" />
                  <span>Screen Timeout &amp; Stay Awake</span>
                </span>
              </div>
              <label className="flex items-center justify-between cursor-pointer text-slate-700">
                <span>Stay Awake while on USB Power</span>
                <input
                  type="checkbox"
                  checked={stayOnUsb}
                  onChange={e => setStayOnUsb(e.target.checked)}
                  className="rounded border-slate-300 text-purple-600"
                />
              </label>
              <div className="flex items-center justify-between text-slate-600 pt-1">
                <span>Display Sleep Timeout:</span>
                <select
                  value={screenTimeout}
                  onChange={e => setScreenTimeout(Number(e.target.value))}
                  className="p-1 rounded bg-white border border-slate-300 text-slate-900 font-mono text-[11px]"
                >
                  <option value={120000}>2 Minutes</option>
                  <option value={300000}>5 Minutes</option>
                  <option value={600000}>10 Minutes (Standard)</option>
                  <option value={1800000}>30 Minutes</option>
                </select>
              </div>
            </div>

            {/* Network Time NTP & Lock Screen */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 flex items-center gap-2">
                  <Eye className="w-4 h-4 text-emerald-600" />
                  <span>Time &amp; Keyguard Automation</span>
                </span>
              </div>
              <label className="flex items-center justify-between cursor-pointer text-slate-700">
                <span>Force Auto-NTP Time &amp; Timezone</span>
                <input
                  type="checkbox"
                  checked={autoNtpTime}
                  onChange={e => setAutoNtpTime(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer text-slate-700 pt-1">
                <span>Skip Swipe Lock Screen on Wake</span>
                <input
                  type="checkbox"
                  checked={disableKeyguardLock}
                  onChange={e => setDisableKeyguardLock(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
              </label>
            </div>

          </div>

          {/* Mobile Threat Hardening Strip */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Mobile Threat Defense Hardening (Overlay · USB · Sideload)</span>
              </span>
              <span className="text-[11px] font-mono text-slate-500">Defensive Policy</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              <label className="flex items-center justify-between gap-2 cursor-pointer p-2.5 rounded-xl bg-white border border-slate-200 text-slate-700">
                <span>Restrict Overlay Windows (SYSTEM_ALERT_WINDOW)</span>
                <input
                  type="checkbox"
                  checked={restrictOverlays}
                  onChange={e => setRestrictOverlays(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 shrink-0"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer p-2.5 rounded-xl bg-white border border-slate-200 text-slate-700">
                <span>Block Non-Market Sideloading</span>
                <input
                  type="checkbox"
                  checked={blockUnknownSources}
                  onChange={e => setBlockUnknownSources(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 shrink-0"
                />
              </label>
              <label className="flex items-center justify-between gap-2 cursor-pointer p-2.5 rounded-xl bg-white border border-slate-200 text-slate-700">
                <span>Disable ADB on Handover</span>
                <input
                  type="checkbox"
                  checked={disableAdbAfterStage}
                  onChange={e => setDisableAdbAfterStage(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 shrink-0"
                />
              </label>
            </div>
          </div>

          {applyResult && (
            <div className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
              applyResult.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}>
              {applyResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              )}
              <span>{applyResult.message}</span>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-[11px] text-slate-500 font-mono">
            Zero-root settings injection via AOSP global / secure provider
          </div>
          <button
            onClick={handleApplySettings}
            disabled={isApplying}
            className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-xs shadow-sm flex items-center gap-2 cursor-pointer transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isApplying ? 'Applying Profile...' : 'Standardize Fleet UX Settings'}</span>
          </button>
        </div>

      </div>
    </div>
  );
};
