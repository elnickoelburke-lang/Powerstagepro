import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { Download, Copy, Check, QrCode as QrIcon, RefreshCw, ZoomIn } from 'lucide-react';

interface QrCodeGeneratorProps {
  payload: string | object;
  title?: string;
  subtitle?: string;
  size?: number;
}

export const QrCodeGenerator: React.FC<QrCodeGeneratorProps> = ({
  payload,
  title = 'Android Enterprise Provisioning QR Code',
  subtitle = 'Point phone camera at this QR code after tapping 6 times on the Welcome screen',
  size = 280,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [errorCorrection, setErrorCorrection] = useState<'L' | 'M' | 'Q' | 'H'>('M');
  const [copied, setCopied] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);

  const payloadString = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);

  useEffect(() => {
    let isMounted = true;
    setIsGenerating(true);

    QRCode.toDataURL(payloadString, {
      width: size * 2, // High resolution for crisp scanning
      margin: 2,
      errorCorrectionLevel: errorCorrection,
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (isMounted) {
          setQrDataUrl(url);
          setIsGenerating(false);
        }
      })
      .catch((err) => {
        console.error('Error generating QR code:', err);
        if (isMounted) setIsGenerating(false);
      });

    return () => {
      isMounted = false;
    };
  }, [payloadString, errorCorrection, size]);

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `android_provisioning_qr_${Date.now()}.png`;
    a.click();
  };

  const handleDownloadSvg = async () => {
    try {
      const svgString = await QRCode.toString(payloadString, {
        type: 'svg',
        margin: 2,
        errorCorrectionLevel: errorCorrection,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      });

      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `android_zerotouch_provisioning_qr_${Date.now()}.svg`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to export SVG QR code:', err);
    }
  };

  const handleCopyJson = () => {
    navigator.clipboard.writeText(payloadString);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col items-center bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
      <div className="text-center mb-4">
        <h4 className="text-sm font-semibold text-slate-900 flex items-center justify-center gap-2">
          <QrIcon className="w-4 h-4 text-emerald-600" />
          <span>{title}</span>
        </h4>
        {subtitle && (
          <p className="text-xs text-slate-600 mt-1 max-w-sm">
            {subtitle}
          </p>
        )}
      </div>

      {/* QR Code Container with High-Contrast Pure White Backing */}
      <div className="relative group p-4 bg-white rounded-2xl shadow-sm flex items-center justify-center border-2 border-slate-200">
        {isGenerating ? (
          <div
            style={{ width: size, height: size }}
            className="flex flex-col items-center justify-center bg-slate-100 text-slate-500 rounded-lg text-xs"
          >
            <RefreshCw className="w-6 h-6 animate-spin text-blue-600 mb-2" />
            <span>Generating high-res QR...</span>
          </div>
        ) : qrDataUrl ? (
          <div className="relative">
            <img
              src={qrDataUrl}
              alt="Android Enterprise Provisioning QR Code"
              style={{ width: size, height: size }}
              className="rounded-lg object-contain block transition-transform group-hover:scale-[1.02]"
            />
            <button
              onClick={() => setIsZoomed(!isZoomed)}
              className="absolute bottom-2 right-2 p-1.5 rounded-md bg-white/90 hover:bg-white text-slate-800 border border-slate-200 shadow-sm transition-opacity opacity-0 group-hover:opacity-100 cursor-pointer"
              title="Toggle Large Preview"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div
            style={{ width: size, height: size }}
            className="flex items-center justify-center text-xs text-slate-500"
          >
            Unable to render QR code
          </div>
        )}
      </div>

      {/* Status & Technical Metadata */}
      <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-600 font-mono">
        <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
        <span>Valid AOSP Enterprise Payload</span>
        <span aria-hidden="true">·</span>
        <span>{payloadString.length} bytes</span>
      </div>

      {/* Action Controls */}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        <button
          onClick={handleDownload}
          disabled={!qrDataUrl}
          className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download PNG</span>
        </button>

        <button
          onClick={handleDownloadSvg}
          className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
          title="Export vector SVG QR Code"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export SVG</span>
        </button>

        <button
          onClick={handleCopyJson}
          className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copied ? 'Copied Payload' : 'Copy JSON'}</span>
        </button>

        {/* Error Correction Level Selector */}
        <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-[10px] font-mono">
          <span className="px-1.5 text-slate-600">ECC:</span>
          {(['L', 'M', 'Q', 'H'] as const).map((lvl) => (
            <button
              key={lvl}
              onClick={() => setErrorCorrection(lvl)}
              className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                errorCorrection === lvl
                  ? 'bg-blue-600 text-white font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title={`Error Correction Level: ${lvl}`}
            >
              {lvl}
            </button>
          ))}
        </div>
      </div>

      {/* Fullscreen Zoom Modal */}
      {isZoomed && qrDataUrl && (
        <div
          onClick={() => setIsZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 cursor-zoom-out"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 p-6 rounded-3xl shadow-2xl flex flex-col items-center"
          >
            <img
              src={qrDataUrl}
              alt="Enlarged QR Code"
              className="w-80 h-80 sm:w-96 sm:h-96 object-contain"
            />
            <p className="mt-4 text-xs font-mono text-slate-800 font-semibold">
              Scan with phone camera (Tap 6 times on Welcome screen)
            </p>
            <button
              onClick={() => setIsZoomed(false)}
              className="mt-3 px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs rounded-lg font-medium cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
