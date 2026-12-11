/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Monitor,
  X,
  Camera,
  Volume2,
  VolumeX,
  RotateCcw,
  Play,
  Pause,
  ArrowLeft,
  Circle,
  Square,
  Power,
  MousePointer,
  CheckCircle2,
  Terminal,
  RefreshCw,
  Zap,
  Download,
  Check,
  Copy,
  AlertTriangle,
  Usb,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  assembleAdisaProofPackage,
  exportAdisaSubmissionBundle,
} from '../utils/adisaSubmissionAssembler';
import { executeLiveAdbShell, isAnyHardwareConnected } from '../utils/hardwareAdbBridge';

interface WebUsbScreenMirrorModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProfile?: OEMProfile;
  isDark?: boolean;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const WebUsbScreenMirrorModal: React.FC<WebUsbScreenMirrorModalProps> = ({
  isOpen,
  onClose,
  selectedProfile,
  onLogTelemetry,
}) => {
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [touchMode, setTouchMode] = useState<'tap' | 'broken_glass'>('tap');
  const [lastInputEvent, setLastInputEvent] = useState<string>('Awaiting live hardware command');
  const [hardwareError, setHardwareError] = useState<string | null>(null);
  const [lastFrameTime, setLastFrameTime] = useState<string | null>(null);
  const [deviceSize, setDeviceSize] = useState<{ w: number; h: number }>({ w: 1080, h: 2400 });
  const [keyboardText, setKeyboardText] = useState('');
  const [isDismissingOobe, setIsDismissingOobe] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [isCopiedAdisa, setIsCopiedAdisa] = useState(false);
  const [isAssemblingAdisa, setIsAssemblingAdisa] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const captureLiveFrame = useCallback(async () => {
    setIsCapturing(true);
    setHardwareError(null);
    try {
      const sizeRes = await executeLiveAdbShell('wm size');
      if (!sizeRes.ok) {
        throw new Error(sizeRes.error || 'No live Android device attached over WebUSB ADB or Host Bridge.');
      }
      const sizeMatch = sizeRes.stdout.match(/(\d+)\s*x\s*(\d+)/);
      if (sizeMatch) {
        setDeviceSize({ w: Number(sizeMatch[1]), h: Number(sizeMatch[2]) });
      }

      const frameRes = await executeLiveAdbShell('screencap -p | base64 -w 0 2>/dev/null || screencap -p | base64');
      if (!frameRes.ok) {
        throw new Error(frameRes.error || 'Live framebuffer capture (screencap -p) failed.');
      }

      const b64 = frameRes.stdout.replace(/[^A-Za-z0-9+/=]/g, '');
      if (!b64) {
        throw new Error('Device returned an empty framebuffer stream.');
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const img = new Image();
          img.onload = () => {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          };
          img.onerror = () => {
            setHardwareError('Received non-PNG framebuffer bytes from device screencap.');
          };
          img.src = `data:image/png;base64,${b64}`;
        }
      }
      setLastFrameTime(new Date().toLocaleTimeString());
    } catch (err: any) {
      setAutoRefresh(false);
      setHardwareError(
        err?.message ||
          'Hardware required: connect a physical Android handset over WebUSB ADB or start Host Companion Bridge (127.0.0.1:8765).'
      );
    } finally {
      setIsCapturing(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !autoRefresh) return;
    void captureLiveFrame();
    const timer = setInterval(() => {
      void captureLiveFrame();
    }, 1500);
    return () => clearInterval(timer);
  }, [isOpen, autoRefresh, captureLiveFrame]);

  useEffect(() => {
    if (!isOpen) return;
    setHardwareError(null);
    let active = true;
    void isAnyHardwareConnected().then((hw) => {
      if (active && hw.connected) {
        void captureLiveFrame();
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen, captureLiveFrame]);

  const dispatchInputCommand = async (adbShellCmd: string, label: string) => {
    setHardwareError(null);
    setLastInputEvent(`${label} -> adb shell ${adbShellCmd}`);
    onLogTelemetry?.('action', label, `adb shell ${adbShellCmd}`);

    const res = await executeLiveAdbShell(adbShellCmd);
    if (!res.ok) {
      setHardwareError(res.error || `Failed executing "${adbShellCmd}" on hardware.`);
      onLogTelemetry?.('warn', res.error || `Hardware required for: ${adbShellCmd}`);
      return false;
    }
    onLogTelemetry?.('success', `Dispatched via ${res.transport}: ${adbShellCmd}`);
    void captureLiveFrame();
    return true;
  };

  const handlePerformLiveOobeDismiss = async () => {
    setIsDismissingOobe(true);
    setHardwareError(null);
    const t0 = performance.now();
    const setupPkg = selectedProfile?.setupPackage || 'com.google.android.setupwizard';
    const launcherPkg = selectedProfile?.launcherPackage || 'com.google.android.apps.nexuslauncher';
    const cmd = [
      'settings put global device_provisioned 1',
      'settings put secure user_setup_complete 1',
      'am broadcast -a com.google.android.setupwizard.COMMISSIONING_COMPLETE || true',
      `pm disable-user --user 0 ${setupPkg} 2>/dev/null || true`,
      `am start -a android.intent.action.MAIN -c android.intent.category.HOME || monkey -p ${launcherPkg} -c android.intent.category.LAUNCHER 1`,
    ].join(' ; ');

    const res = await executeLiveAdbShell(cmd);
    const elapsedMs = Math.round(performance.now() - t0);
    setIsDismissingOobe(false);

    if (!res.ok) {
      setHardwareError(res.error || 'Hardware required to dismiss OOBE on live device.');
      return;
    }

    setToastMsg(`Live OOBE dismissed via ${res.transport} in ${elapsedMs}ms.`);
    onLogTelemetry?.('success', `Live OOBE dismissal completed in ${elapsedMs}ms (${res.transport})`, cmd);
    setTimeout(() => setToastMsg(null), 4000);
    void captureLiveFrame();
  };

  const handleCopyAdisaJson = async () => {
    setIsAssemblingAdisa(true);
    setHardwareError(null);
    try {
      const dossier = await assembleAdisaProofPackage({
        targetModel: selectedProfile?.name,
      });
      await navigator.clipboard.writeText(JSON.stringify(dossier, null, 2));
      setIsCopiedAdisa(true);
      onLogTelemetry?.('success', `Copied ADISA Standard 8.0 certificate JSON (${dossier.submissionId})`);
      setTimeout(() => setIsCopiedAdisa(false), 2500);
    } catch (e: any) {
      setHardwareError(e?.message || 'No live hardware wipe certificates recorded yet.');
    } finally {
      setIsAssemblingAdisa(false);
    }
  };

  const handleDownloadAdisaJson = async () => {
    setHardwareError(null);
    try {
      const dossier = await assembleAdisaProofPackage({
        targetModel: selectedProfile?.name,
      });
      exportAdisaSubmissionBundle(dossier);
      onLogTelemetry?.('success', `Exported ADISA 8.0 JSON bundle: ${dossier.submissionId}`);
    } catch (e: any) {
      setHardwareError(e?.message || 'No live hardware wipe certificates recorded yet.');
    }
  };

  const toDeviceCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return {
      x: Math.round(normX * deviceSize.w),
      y: Math.round(normY * deviceSize.h),
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    touchStartRef.current = toDeviceCoords(e);
  };

  const handleCanvasMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!touchStartRef.current) return;
    const end = toDeviceCoords(e);
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const dist = Math.hypot(end.x - start.x, end.y - start.y);

    if (dist > 30) {
      void dispatchInputCommand(
        `input swipe ${start.x} ${start.y} ${end.x} ${end.y} 250`,
        `SWIPE (${start.x},${start.y})->(${end.x},${end.y})`
      );
    } else {
      void dispatchInputCommand(
        `input tap ${end.x} ${end.y}`,
        `TAP (${end.x}, ${end.y})`
      );
    }
  };

  const handleHardwareKey = (keyName: string, keyCode: number) => {
    void dispatchInputCommand(`input keyevent ${keyCode}`, `KEY ${keyName} (${keyCode})`);
  };

  const handleSendKeyboardText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyboardText.trim()) return;
    const escaped = keyboardText.replace(/"/g, '\\"');
    void dispatchInputCommand(`input text "${escaped}"`, `TEXT INPUT`);
    setKeyboardText('');
  };

  const handleSaveCanvasScreenshot = () => {
    if (!lastFrameTime || !canvasRef.current) {
      setHardwareError('Capture a live device frame first before exporting a PNG screenshot.');
      return;
    }
    const dataUrl = canvasRef.current.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `PowerStage-LiveCapture-${Date.now()}.png`;
    a.click();
    onLogTelemetry?.('success', 'Live hardware screen capture exported as PNG');
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-fade-in">
      <div className="relative w-full max-w-5xl rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-purple-50 text-purple-700 border border-purple-200">
              <Monitor className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold tracking-tight text-slate-900">
                  Live WebUSB Screen Mirror &amp; Touch Digitizer
                </h2>
                <span className="px-2 py-0.5 text-xs font-semibold rounded bg-purple-100 text-purple-700 border border-purple-200">
                  Live Hardware Only
                </span>
                <span className="px-2 py-0.5 text-xs font-mono rounded bg-slate-100 text-slate-700 border border-slate-200">
                  {lastFrameTime ? `Last Frame: ${lastFrameTime}` : 'Awaiting Frame'}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Real-hardware framebuffer capture (screencap -p) and live HID/ADB touch injection for broken-glass digitizer rescue
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Action Bar */}
        <div className="px-6 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-mono text-slate-700">
            <Usb className="w-4 h-4 text-cyan-600" />
            <span>Target: {selectedProfile?.name || 'Connected Android Device'}</span>
            <span className="text-slate-300">|</span>
            <span>
              Panel: {deviceSize.w}x{deviceSize.h}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handlePerformLiveOobeDismiss}
              disabled={isDismissingOobe}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-1.5 transition cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{isDismissingOobe ? 'Staging...' : 'Dismiss OOBE on Live Hardware'}</span>
            </button>

            <button
              onClick={handleCopyAdisaJson}
              disabled={isAssemblingAdisa}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition cursor-pointer ${
                isCopiedAdisa
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 border-indigo-600 text-white'
              }`}
              title="Copies live ADISA Standard 8.0 & NIST 800-88 proof dossier from IndexedDB"
            >
              {isCopiedAdisa ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{isCopiedAdisa ? 'Dossier Copied' : 'Copy Live ADISA JSON'}</span>
            </button>

            <button
              onClick={handleDownloadAdisaJson}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition cursor-pointer"
              title="Download ADISA Standard 8.0 Proof Dossier (.json)"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {toastMsg && (
          <div className="bg-emerald-50 border-b border-emerald-200 text-emerald-800 font-semibold px-6 py-2 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{toastMsg}</span>
          </div>
        )}

        {hardwareError && (
          <div className="bg-rose-50 border-b border-rose-200 text-rose-800 px-6 py-2.5 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{hardwareError}</span>
          </div>
        )}

        {/* Stream Toolbar */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs font-mono">
          <div className="flex items-center gap-3">
            <button
              onClick={() => void captureLiveFrame()}
              disabled={isCapturing}
              className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isCapturing ? 'animate-spin' : ''}`} />
              <span>{isCapturing ? 'Capturing...' : 'Capture Live Frame'}</span>
            </button>

            <button
              onClick={() => setAutoRefresh((v) => !v)}
              className={`px-3 py-1 rounded font-semibold border flex items-center gap-1.5 transition cursor-pointer ${
                autoRefresh
                  ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{autoRefresh ? 'AUTO-POLL ACTIVE' : 'Start Live Poll (1.5s)'}</span>
            </button>
          </div>

          <button
            onClick={handleSaveCanvasScreenshot}
            className="px-3 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded font-semibold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Save Frame PNG</span>
          </button>
        </div>

        {/* Main Body */}
        <div className="flex-1 overflow-y-auto p-6 bg-white flex flex-col lg:flex-row items-center lg:items-start justify-center gap-8">
          {/* Phone Bezel + Live Framebuffer Canvas */}
          <div className="flex flex-col items-center">
            <div className="relative p-3 rounded-[42px] bg-slate-200 border-4 border-slate-300 shadow-lg">
              <div className="relative w-[360px] h-[640px] rounded-[32px] overflow-hidden bg-black">
                <canvas
                  ref={canvasRef}
                  width={360}
                  height={640}
                  onMouseDown={handleCanvasMouseDown}
                  onMouseUp={handleCanvasMouseUp}
                  className="w-full h-full cursor-crosshair block"
                  title="Click or drag to inject live ADB touch/swipe coordinates"
                />
                {!lastFrameTime && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-black/85 pointer-events-none">
                    <Usb className="w-10 h-10 text-slate-400 mb-3" />
                    <p className="text-sm font-semibold text-slate-100">No Live Framebuffer Loaded</p>
                    <p className="text-xs text-slate-300 mt-1.5 max-w-[260px]">
                      Connect an Android handset via WebUSB ADB or start the Host Companion Bridge, then click &ldquo;Capture Live Frame&rdquo;.
                    </p>
                  </div>
                )}
              </div>

              <div className="mt-3 flex items-center justify-around px-4 py-2 bg-white rounded-2xl border border-slate-300 text-slate-700 shadow-xs">
                <button
                  onClick={() => handleHardwareKey('BACK', 4)}
                  className="p-2 hover:text-slate-950 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  title="Android Back (KeyEvent 4)"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleHardwareKey('HOME', 3)}
                  className="p-2 hover:text-slate-950 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  title="Android Home (KeyEvent 3)"
                >
                  <Circle className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleHardwareKey('RECENTS', 187)}
                  className="p-2 hover:text-slate-950 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                  title="Android Recents (KeyEvent 187)"
                >
                  <Square className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handleHardwareKey('POWER', 26)}
                  className="p-2 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                  title="Power Lock/Wake (KeyEvent 26)"
                >
                  <Power className="w-4 h-4" />
                </button>
              </div>
            </div>

            <span className="text-[11px] text-slate-500 font-mono mt-2">
              Target coordinate space: {deviceSize.w} x {deviceSize.h}
            </span>
          </div>

          {/* Right Panel: Digitizer & Input Controls */}
          <div className="w-full lg:w-96 space-y-4">
            <div className="p-4 rounded-xl border border-purple-200 bg-purple-50/70 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MousePointer className="w-4 h-4 text-purple-600" />
                  <h3 className="text-sm font-semibold text-purple-950">Broken Glass Digitizer Rescue</h3>
                </div>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-purple-100 text-purple-700 border border-purple-200">
                  Live ADB Input
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Clicks and drags on the mirrored frame transmit scaled physical screen coordinates directly via{' '}
                <code className="px-1 py-0.5 rounded bg-purple-100 text-purple-800">adb shell input tap / swipe</code>.
              </p>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  onClick={() => setTouchMode('tap')}
                  className={`py-2 px-3 rounded-lg font-medium border text-center transition cursor-pointer ${
                    touchMode === 'tap'
                      ? 'bg-purple-600 border-purple-600 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Standard Tap/Swipe
                </button>
                <button
                  onClick={() => setTouchMode('broken_glass')}
                  className={`py-2 px-3 rounded-lg font-medium border text-center transition cursor-pointer ${
                    touchMode === 'broken_glass'
                      ? 'bg-purple-600 border-purple-600 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Broken Glass Override
                </button>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Terminal className="w-4 h-4 text-blue-600" />
                <span>Remote Text &amp; Passcode Injector</span>
              </h3>
              <form onSubmit={handleSendKeyboardText} className="flex gap-2">
                <input
                  type="text"
                  placeholder="Type text or passcode..."
                  value={keyboardText}
                  onChange={(e) => setKeyboardText(e.target.value)}
                  className="flex-1 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 placeholder-slate-400 font-mono focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
                >
                  Inject
                </button>
              </form>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Hardware Key Shortcuts</h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  onClick={() => handleHardwareKey('VOL_UP', 24)}
                  className="py-2 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" /> Vol +
                </button>
                <button
                  onClick={() => handleHardwareKey('VOL_DOWN', 25)}
                  className="py-2 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <VolumeX className="w-3.5 h-3.5" /> Vol -
                </button>
                <button
                  onClick={() => handleHardwareKey('WAKE', 224)}
                  className="py-2 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Power className="w-3.5 h-3.5 text-amber-600" /> Wake Device
                </button>
                <button
                  onClick={() => void dispatchInputCommand('settings put system accelerometer_rotation 0 ; settings put system user_rotation 1', 'ROTATE 90')}
                  className="py-2 px-3 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Rotate 90°
                </button>
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono space-y-1">
              <div className="text-slate-500 text-[10px] uppercase font-bold tracking-wider">Last ADB Input Event</div>
              <div className="text-emerald-700 truncate">{lastInputEvent}</div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <div>Transport: WebUSB ADB / Host Companion Bridge (`screencap -p` &amp; `input`)</div>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium transition cursor-pointer"
          >
            Close Mirror
          </button>
        </div>
      </div>
    </div>
  );
};
