/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { Camera, X, CheckCircle2, AlertTriangle, Scan, Copy, Shield, RefreshCw, Barcode } from 'lucide-react';
import { formatHardwarePolicyError } from '../utils/hardwarePolicyGuard';

interface BarcodeImeiScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectImei: (imei: string) => void;
  onQueueNistWipe?: (imei: string) => void;
  onCheckBlacklist?: (imei: string) => void;
  colorTheme?: 'light' | 'dark';
}

/**
 * Validates 15-digit IMEI using standard Luhn Algorithm
 */
export function validateLuhnImei(imei: string): boolean {
  const clean = imei.replace(/\D/g, '');
  if (clean.length !== 15) return false;

  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = parseInt(clean.charAt(i), 10);
    // Double every second digit from the left (index 1, 3, 5...)
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export const BarcodeImeiScannerModal: React.FC<BarcodeImeiScannerModalProps> = ({
  isOpen,
  onClose,
  onSelectImei,
  onQueueNistWipe,
  onCheckBlacklist,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [streamActive, setStreamActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scannedResult, setScannedResult] = useState<string | null>(null);
  const [scanType, setScanType] = useState<'imei' | 'serial' | 'qr_dpc' | 'general'>('imei');
  const [manualInput, setManualInput] = useState('');
  const [copied, setCopied] = useState(false);

  // Initialize camera stream when modal opens
  useEffect(() => {
    let stream: MediaStream | null = null;
    let scanInterval: any = null;

    if (isOpen) {
      setCameraError(null);
      setScannedResult(null);

      navigator.mediaDevices?.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      })
      .then(s => {
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          videoRef.current.play().catch(e => console.warn('Video play err:', e));
          setStreamActive(true);
        }

        // Initialize BarcodeDetector if natively supported in Chromium
        if ('BarcodeDetector' in window) {
          try {
            const detector = new (window as any).BarcodeDetector({
              formats: ['code_128', 'qr_code', 'data_matrix', 'ean_13', 'itf']
            });

            scanInterval = setInterval(async () => {
              if (videoRef.current && videoRef.current.readyState === 4) {
                try {
                  const barcodes = await detector.detect(videoRef.current);
                  if (barcodes.length > 0) {
                    const rawValue = barcodes[0].rawValue.trim();
                    handleParsedCode(rawValue);
                  }
                } catch {
                  // Fallback frame capture
                }
              }
            }, 300);
          } catch (e) {
            console.warn('BarcodeDetector error:', e);
          }
        }
      })
      .catch(err => {
        console.warn('Camera stream error:', err);
        setCameraError(formatHardwarePolicyError(err, 'Camera'));
      });
    }

    return () => {
      if (scanInterval) clearInterval(scanInterval);
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
      }
      setStreamActive(false);
    };
  }, [isOpen]);

  const handleParsedCode = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '');
    setScannedResult(raw);

    if (digitsOnly.length === 15) {
      setScanType('imei');
    } else if (raw.includes('android.app.extra.PROVISIONING') || raw.startsWith('{')) {
      setScanType('qr_dpc');
    } else if (raw.length >= 8 && raw.length <= 16) {
      setScanType('serial');
    } else {
      setScanType('general');
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    handleParsedCode(manualInput.trim());
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!isOpen) return null;

  const isLuhnValid = scannedResult ? validateLuhnImei(scannedResult) : false;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-xl rounded-3xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh] bg-white border-slate-200 text-slate-900">
        {/* Header */}
        <div className="px-6 py-4 border-b flex items-center justify-between border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-100 text-blue-600">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base tracking-tight text-slate-900">Optical Barcode &amp; IMEI Scanner</h3>
              <p className="text-xs text-slate-600">
                Real-time camera feed with Code-128, DataMatrix &amp; Luhn 15-digit validation
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl transition-colors cursor-pointer hover:bg-slate-200/70 text-slate-500 hover:text-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Camera Viewport / Scanner Reticle */}
        <div className="relative aspect-video w-full bg-black flex items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`w-full h-full object-cover transition-opacity duration-300 ${streamActive ? 'opacity-100' : 'opacity-0'}`}
          />
          <canvas ref={canvasRef} className="hidden" />

          {/* Target Reticle */}
          {streamActive && !scannedResult && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-3/4 h-32 border-2 border-emerald-400/80 rounded-2xl relative shadow-[0_0_20px_rgba(52,199,89,0.3)]">
                {/* Scanning laser bar animation */}
                <div className="absolute left-0 right-0 h-0.5 bg-emerald-400 shadow-[0_0_8px_#34c759] animate-pulse top-1/2 -translate-y-1/2" />
                <div className="absolute -top-6 left-0 right-0 text-center">
                  <span className="text-[10px] font-mono tracking-wider font-bold bg-black/60 text-emerald-400 px-2 py-0.5 rounded">
                    ALIGN CODE-128 / IMEI BARCODE
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Camera Error / Placeholder */}
          {cameraError && (
            <div className="p-6 text-center max-w-sm">
              <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto mb-2" />
              <p className="text-xs text-zinc-200 font-medium mb-4">{cameraError}</p>
              <p className="text-[11px] text-zinc-400">
                You can directly paste or type the device IMEI or barcode below:
              </p>
            </div>
          )}
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-4 overflow-y-auto bg-white">
          {/* Scanned Result Banner */}
          {scannedResult ? (
            <div className="p-4 rounded-2xl border bg-emerald-50 border-emerald-200">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                      Decoded {scanType.toUpperCase()} Payload
                    </span>
                    {scanType === 'imei' && (
                      <span className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                        isLuhnValid 
                          ? 'bg-emerald-100 text-emerald-800' 
                          : 'bg-rose-100 text-rose-800'
                      }`}>
                        {isLuhnValid ? 'Luhn Verified (Valid IMEI)' : 'Checksum Mismatch'}
                      </span>
                    )}
                  </div>
                  <div className="font-mono font-bold text-lg text-emerald-800 break-all">
                    {scannedResult}
                  </div>
                </div>

                <button
                  onClick={() => copyToClipboard(scannedResult)}
                  className="p-2 rounded-xl text-xs font-semibold flex items-center gap-1 border transition-colors cursor-pointer bg-white border-slate-200 hover:bg-slate-50 text-slate-700"
                  title="Copy to clipboard"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>

              {/* Action Buttons */}
              <div className="mt-4 flex flex-wrap gap-2 pt-3 border-t border-emerald-200">
                <button
                  onClick={() => {
                    onSelectImei(scannedResult);
                    onClose();
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#0071e3] text-white hover:bg-[#0077ed] transition shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Scan className="w-3.5 h-3.5" />
                  <span>Apply to Active Staging Profile</span>
                </button>

                {onCheckBlacklist && (
                  <button
                    onClick={() => {
                      onCheckBlacklist(scannedResult);
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 bg-white border-slate-200 hover:bg-slate-50 text-slate-700"
                  >
                    <Shield className="w-3.5 h-3.5 text-blue-600" />
                    <span>Check GSMA Blacklist</span>
                  </button>
                )}

                {onQueueNistWipe && (
                  <button
                    onClick={() => {
                      onQueueNistWipe(scannedResult);
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 bg-white border-slate-200 hover:bg-slate-50 text-slate-700"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-rose-600" />
                    <span>Queue NIST 800-88 Sanitization</span>
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {/* Manual Input / Barcode Gun Fallback */}
          <form onSubmit={handleManualSubmit} className="space-y-2">
            <label className="text-xs font-semibold flex items-center justify-between text-slate-700">
              <span className="flex items-center gap-1.5">
                <Barcode className="w-3.5 h-3.5 text-blue-600" />
                <span>Manual IMEI or Handheld Barcode Wand Input:</span>
              </span>
              <span className="text-[10px] font-mono text-slate-500">15-Digit GSMA TAC/FAC</span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Scan or paste 15-digit IMEI (e.g. 359128114092185)"
                className="flex-1 px-3.5 py-2 rounded-xl text-xs font-mono border focus:outline-hidden focus:ring-2 focus:ring-blue-500/50 bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#0071e3] text-white hover:bg-[#0077ed] transition cursor-pointer whitespace-nowrap"
              >
                Validate
              </button>
            </div>
          </form>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t flex items-center justify-between text-[11px] border-slate-200 bg-slate-50 text-slate-600">
          <span>Complies with ISO/IEC 15420 Code-128 &amp; GSMA IMEI Formats</span>
          <button
            onClick={onClose}
            className="font-medium hover:underline cursor-pointer text-slate-700"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
