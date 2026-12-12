/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Public Certificate Verification Portal Modal
 * Automatically opens when visiting `/?verify_cert=<CERT_ID>` (e.g., from a
 * printed PDF QR code) or when launched manually, verifying authenticity against
 * the live server ledger and permanent zero-PII Cloud Firestore proofs.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Copy,
  Check,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  verifyCertificateUniversal,
  type UniversalCertVerificationResult,
} from '../utils/operationalAuditSync';

export interface PublicCertificateVerifyModalProps {
  isOpen: boolean;
  initialCertificateId: string;
  onClose: () => void;
}

export const PublicCertificateVerifyModal: React.FC<PublicCertificateVerifyModalProps> = ({
  isOpen,
  initialCertificateId,
  onClose,
}) => {
  const [certInput, setCertInput] = useState(initialCertificateId);
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<UniversalCertVerificationResult | null>(null);
  const [copied, setCopied] = useState(false);

  const runVerify = useCallback(async (certId: string) => {
    const clean = certId.trim();
    if (!clean) return;
    setVerifying(true);
    try {
      const res = await verifyCertificateUniversal(clean);
      setResult(res);
    } finally {
      setVerifying(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setCertInput(initialCertificateId);
    if (initialCertificateId.trim()) {
      void runVerify(initialCertificateId);
    } else {
      setResult(null);
    }
  }, [isOpen, initialCertificateId, runVerify]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyDigest = async () => {
    if (!result?.sha256DigestHex) return;
    try {
      await navigator.clipboard.writeText(result.sha256DigestHex);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-5">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
                PowerStage Pro Certificate Verification
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                ECDSA P-256 Cryptographic Proof · Permanent Cloud Firestore Registry
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Certificate Verification"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runVerify(certInput);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={certInput}
                onChange={(e) => setCertInput(e.target.value)}
                placeholder="PS-CERT-YYYYMMDD-XXXXXXXX"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={verifying || !certInput.trim()}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors shrink-0"
            >
              {verifying ? 'Verifying…' : 'Verify Certificate'}
            </button>
          </form>

          {result && (
            <div
              className={`rounded-xl border p-4 space-y-3 ${
                result.verified
                  ? 'border-emerald-300 dark:border-emerald-700/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-rose-300 dark:border-rose-700/70 bg-rose-50/70 dark:bg-rose-950/30'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {result.verified ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {result.verified ? 'VERIFIED AUTHENTIC & UNTAMPERED' : 'VERIFICATION FAILED'}
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                      {result.message}
                    </p>
                  </div>
                </div>
                {result.source !== 'not_found' && (
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shrink-0">
                    <Cloud className="w-3 h-3 text-emerald-600" />
                    {result.source === 'firestore_public_proof' ? 'Firestore Proof' : 'Live Ledger'}
                  </span>
                )}
              </div>

              {result.source !== 'not_found' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Certificate ID</div>
                    <div className="font-mono font-semibold text-slate-900 dark:text-white">{result.certificateId}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Issued At (UTC)</div>
                    <div className="font-mono text-slate-800 dark:text-slate-200">{result.issuedAtIso || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Facility / Organization</div>
                    <div className="font-semibold text-slate-900 dark:text-white">{result.organization || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Device Hardware</div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {result.deviceOem} {result.deviceModel} ({String(result.platform || '').toUpperCase()})
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">Standard & Outcome</div>
                    <div className="text-slate-900 dark:text-white">
                      {result.wipeStandard} · <span className="font-bold text-emerald-700 dark:text-emerald-400">{result.wipeResult}</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-500">QC Checks Passed / Key ID</div>
                    <div className="font-mono text-slate-800 dark:text-slate-200">
                      {result.qcCheckCount ?? 0} checks · {result.kid || 'ecdsa-p256'}
                    </div>
                  </div>
                  {result.sha256DigestHex && (
                    <div className="sm:col-span-2">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Payload SHA-256 Digest</div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <code className="text-[11px] font-mono break-all text-slate-800 dark:text-slate-200 bg-white/80 dark:bg-slate-950/70 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 flex-1">
                          {result.sha256DigestHex}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyDigest}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
                          title="Copy SHA-256 digest"
                        >
                          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Privacy Notice: Public QR verification proofs never store technician emails or raw customer serial numbers. To match a physical handset, compare the SHA-256 digest printed on the signed PDF certificate with the verified digest shown above.
          </p>
        </div>
      </div>
    </div>
  );
};
