/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Copy,
  Pause,
  Play,
  QrCode,
  RotateCcw,
  SkipBack,
  SkipForward,
  Upload,
  Sparkles,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  OpticalAssemblyState,
  OpticalSessionAssembler,
  encodeOpticalPackets,
} from '../utils/opticalQrCodec';
import { formatHardwarePolicyError } from '../utils/hardwarePolicyGuard';

interface OpticalTwoWayBridgePanelProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (
    level: 'info' | 'success' | 'warn' | 'action',
    msg: string,
    cmd?: string
  ) => void;
}

export const OpticalTwoWayBridgePanel: React.FC<OpticalTwoWayBridgePanelProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [txText, setTxText] = useState<string>(() =>
    JSON.stringify(
      {
        action: 'STAGE_DEVICE_BUNDLE',
        profile: selectedProfile.id,
        setupPackage: selectedProfile.setupPackage,
        settings: {
          device_provisioned: 1,
          user_setup_complete: 1,
        },
        launchHome: true,
      },
      null,
      2
    )
  );
  const [chunkSize, setChunkSize] = useState<number>(130);
  const [fps, setFps] = useState<number>(3);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [frameIndex, setFrameIndex] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const txCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const packets = useMemo(() => encodeOpticalPackets(txText, chunkSize), [txText, chunkSize]);

  useEffect(() => {
    setFrameIndex(0);
  }, [packets]);

  // Animate frame loop
  useEffect(() => {
    if (!isPlaying || packets.length <= 1) return;
    const intervalMs = Math.max(110, Math.round(1000 / Math.max(1, fps)));
    const timer = setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % packets.length);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isPlaying, fps, packets.length]);

  const currentPacket = packets[frameIndex % packets.length] || packets[0];

  // Draw current QR frame onto canvas
  useEffect(() => {
    const canvas = txCanvasRef.current;
    if (!canvas || !currentPacket) return;
    void QRCode.toCanvas(canvas, currentPacket.raw, {
      width: 260,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
  }, [currentPacket]);

  // Receiver state (Webcam + Image upload + jsQR)
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const assemblerRef = useRef<OpticalSessionAssembler>(new OpticalSessionAssembler());

  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lastScannedRaw, setLastScannedRaw] = useState<string>('');
  const [assembly, setAssembly] = useState<OpticalAssemblyState | null>(null);
  const [plainQrResult, setPlainQrResult] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const handleDecodedQrText = (decoded: string) => {
    if (!decoded) return;
    setLastScannedRaw(decoded);
    const res = assemblerRef.current.ingest(decoded);
    if (res.isPacket) {
      setPlainQrResult(null);
      setAssembly(res.state);
      if (res.state?.completed && res.state.crcValid) {
        onLogTelemetry?.(
          'success',
          `Optical QR stream decoded (${res.state.total} frames, CRC ${res.state.expectedCrc32} OK)`
        );
      }
    } else {
      setPlainQrResult(decoded);
    }
  };

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser. Use "Decode Image File" below instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err: any) {
      setCameraError(formatHardwarePolicyError(err, 'Camera'));
      setCameraActive(false);
    }
  };

  // Continuous jsQR decoding loop while camera is running
  useEffect(() => {
    if (!cameraActive) return;
    let rafId = 0;
    let lastScanAt = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastScanAt < 65) return; // ~15 scans/sec
      lastScanAt = now;

      const video = videoRef.current;
      const canvas = scanCanvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;

      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, vw, vh);
      const imageData = ctx.getImageData(0, 0, vw, vh);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (code?.data) {
        handleDecodedQrText(code.data);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [cameraActive]);

  const handleDecodeUploadedImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = scanCanvasRef.current || document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, img.width, img.height);
          const code = jsQR(data.data, data.width, data.height, {
            inversionAttempts: 'attemptBoth',
          });
          if (code?.data) {
            handleDecodedQrText(code.data);
          } else {
            setCameraError('No QR code detected inside the uploaded image.');
          }
        }
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.src = url;
    e.target.value = '';
  };

  const handleCopy = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const loadPreset = (preset: 'setup_bundle' | 'wifi_dpc' | 'adb_script' | 'ack') => {
    if (preset === 'setup_bundle') {
      setTxText(
        JSON.stringify(
          {
            action: 'STAGE_DEVICE_BUNDLE',
            profile: selectedProfile.id,
            setupPackage: selectedProfile.setupPackage,
            settings: { device_provisioned: 1, user_setup_complete: 1 },
            launchHome: true,
          },
          null,
          2
        )
      );
    } else if (preset === 'wifi_dpc') {
      setTxText(
        JSON.stringify({
          'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
            'com.afwsamples.testdpc/.DeviceAdminReceiver',
          'android.app.extra.PROVISIONING_SKIP_ENCRYPTION': true,
          'android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED': true,
          'android.app.extra.PROVISIONING_WIFI_SSID': 'StagingBenchWiFi',
        })
      );
    } else if (preset === 'adb_script') {
      setTxText(
        [
          `pm disable-user --user 0 ${selectedProfile.setupPackage}`,
          'settings put global device_provisioned 1',
          'settings put secure user_setup_complete 1',
          'am start -a android.intent.action.MAIN -c android.intent.category.HOME',
        ].join('\n')
      );
    } else {
      setTxText(
        JSON.stringify({
          type: 'OPTICAL_ACK',
          status: 'VERIFIED_OK',
          receivedMsgId: assembly?.msgId || 'LIVE',
          timestamp: new Date().toISOString(),
        })
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Simple Plain-English Banner */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-600">
            Method #5 · Zero-Cable / Zero-Wi-Fi Optical Link
          </div>
          <h3 className="text-base font-bold text-slate-900">
            Screen-and-Camera Two-Way Animated QR Bridge
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
            Works even if a phone has a damaged USB port, no Wi-Fi, and no Bluetooth. The sender flashes numbered QR frames like a tiny flipbook, and the receiver&apos;s camera catches every piece in any order and verifies it with a checksum.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => loadPreset('setup_bundle')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer"
          >
            Setup Preset
          </button>
          <button
            type="button"
            onClick={() => loadPreset('wifi_dpc')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer"
          >
            TestDPC + Wi-Fi
          </button>
          <button
            type="button"
            onClick={() => loadPreset('adb_script')}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer"
          >
            Shell Script
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* LEFT: OPTICAL TRANSMITTER */}
        <section className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <QrCode className="w-4 h-4 text-blue-600" />
              <h4 className="text-sm font-bold text-slate-900">1. Optical Transmitter (Screen Out)</h4>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {packets.length} frame{packets.length === 1 ? '' : 's'} · ID {currentPacket?.msgId}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="p-3 rounded-2xl border-2 border-slate-900 bg-white shrink-0">
              <canvas ref={txCanvasRef} className="block w-[240px] h-[240px]" />
            </div>

            <div className="flex-1 w-full space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1 font-mono tabular-nums">
                <div className="flex justify-between text-slate-700">
                  <span>Current Frame:</span>
                  <strong className="text-slate-900">
                    {currentPacket?.index ?? 1} / {packets.length}
                  </strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>CRC-32 Check:</span>
                  <strong className="text-slate-900">{currentPacket?.crc32}</strong>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>Speed:</span>
                  <strong className="text-slate-900">{fps} frames/sec</strong>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPlaying((v) => !v)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{isPlaying ? 'Pause' : 'Play Loop'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setFrameIndex((i) => (i - 1 + packets.length) % packets.length);
                  }}
                  className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                  aria-label="Previous frame"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setFrameIndex((i) => (i + 1) % packets.length);
                  }}
                  className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                  aria-label="Next frame"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="flex justify-between text-[11px] text-slate-600">
                  <span>Playback Speed ({fps} FPS)</span>
                  <span>Slower = easier for camera</span>
                </label>
                <input
                  type="range"
                  min={1}
                  max={8}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>

              <div className="space-y-1.5">
                <label className="flex justify-between text-[11px] text-slate-600">
                  <span>Characters per QR Frame ({chunkSize})</span>
                  <span>Smaller = bigger QR squares</span>
                </label>
                <input
                  type="range"
                  min={60}
                  max={260}
                  step={10}
                  value={chunkSize}
                  onChange={(e) => setChunkSize(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Data or Command to Beam via Screen
            </label>
            <textarea
              rows={5}
              value={txText}
              onChange={(e) => setTxText(e.target.value)}
              className="w-full p-3 rounded-xl border border-slate-300 bg-slate-50 font-mono text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
            />
          </div>
        </section>

        {/* RIGHT: OPTICAL RECEIVER */}
        <section className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-blue-600" />
              <h4 className="text-sm font-bold text-slate-900">2. Optical Receiver (Camera In)</h4>
            </div>
            <div className="flex items-center gap-1.5">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Start Camera Scanner</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <CameraOff className="w-3.5 h-3.5" />
                  <span>Stop Camera</span>
                </button>
              )}
              <label className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Image</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleDecodeUploadedImage}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="relative rounded-2xl border border-slate-200 bg-slate-950 overflow-hidden aspect-video flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
            />
            {!cameraActive && (
              <div className="text-center p-6 space-y-2">
                <Camera className="w-8 h-8 text-slate-500 mx-auto" />
                <p className="text-xs text-slate-300">
                  Point your webcam or phone camera at another screen running PowerStage Optical Transmitter.
                </p>
              </div>
            )}
            <canvas ref={scanCanvasRef} className="hidden" />
          </div>

          {cameraError && (
            <div className="px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
              {cameraError}
            </div>
          )}

          {/* Frame Progress Checklist */}
          {assembly && (
            <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900">
                  Stream {assembly.msgId}: {assembly.receivedIndices.length} / {assembly.total} frames caught
                </span>
                <button
                  type="button"
                  onClick={() => {
                    assemblerRef.current.reset();
                    setAssembly(null);
                    setLastScannedRaw('');
                  }}
                  className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-medium text-slate-700 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: assembly.total }, (_, idx) => idx + 1).map((seq) => {
                  const caught = assembly.receivedIndices.includes(seq);
                  return (
                    <span
                      key={seq}
                      className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                        caught
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold'
                          : 'bg-white border-slate-200 text-slate-400'
                      }`}
                    >
                      #{seq} {caught ? '✓' : '…'}
                    </span>
                  );
                })}
              </div>

              {assembly.completed && assembly.crcValid && assembly.payload !== null && (
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-emerald-700 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Complete &amp; Verified (CRC {assembly.expectedCrc32})</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => loadPreset('ack')}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Send Optical ACK Back</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(assembly.payload || '', 'opt_decoded')}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-700 flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'opt_decoded' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy</span>
                      </button>
                    </div>
                  </div>
                  <pre className="p-3 rounded-xl bg-white border border-slate-200 font-mono text-xs text-slate-900 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                    {assembly.payload}
                  </pre>
                </div>
              )}

              {assembly.error && (
                <div className="text-rose-700 font-mono text-[11px]">{assembly.error}</div>
              )}
            </div>
          )}

          {plainQrResult && (
            <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-xs space-y-1">
              <div className="font-semibold text-blue-900">Standard Single QR Decoded:</div>
              <pre className="font-mono text-slate-800 whitespace-pre-wrap break-all max-h-32 overflow-y-auto">
                {plainQrResult}
              </pre>
            </div>
          )}

          {lastScannedRaw && !assembly && !plainQrResult && (
            <div className="text-[11px] font-mono text-slate-500 truncate">
              Last raw frame: {lastScannedRaw}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
