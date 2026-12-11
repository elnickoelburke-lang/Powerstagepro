/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Lock,
  Unlock,
  Key,
  ShieldCheck,
  Download,
  UploadCloud,
  Copy,
  Check,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  FileCode,
  Sparkles,
  Cloud,
  Trash2,
} from 'lucide-react';
import {
  generateForensicSessionKey,
  encryptForensicArchive,
  decryptForensicArchive,
  ForensicEncryptedArchiveEnvelope,
  EncryptArchiveResult,
  DecryptArchiveResult,
} from '../utils/forensicArchiveCrypto';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import {
  SyncedArchiveManifest,
  subscribeArchiveManifests,
  saveArchiveManifest,
  deleteArchiveManifest,
} from '../services/firestoreSyncService';

interface EvidenceArchiveCryptoVaultProps {
  caseNumber?: string;
  onGenerateRule702Payload?: () => { fileName: string; bytes: Uint8Array } | null;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const EvidenceArchiveCryptoVault: React.FC<EvidenceArchiveCryptoVaultProps> = ({
  caseNumber = 'CASE-2026-001',
  onGenerateRule702Payload,
  onLogTelemetry,
}) => {
  const [activeTab, setActiveTab] = useState<'encrypt' | 'decrypt'>('encrypt');

  // Encrypt state
  const [sourceType, setSourceType] = useState<'rule702' | 'file'>('rule702');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadedFileMime, setUploadedFileMime] = useState<string>('application/octet-stream');
  const [uploadedFileBytes, setUploadedFileBytes] = useState<Uint8Array | null>(null);
  const [keyMode, setKeyMode] = useState<'passphrase' | 'session_key'>('passphrase');
  const [passphrase, setPassphrase] = useState<string>('');
  const [sessionKey, setSessionKey] = useState<string>(() => generateForensicSessionKey());
  const [isEncrypting, setIsEncrypting] = useState<boolean>(false);
  const [encryptError, setEncryptError] = useState<string | null>(null);
  const [encryptResult, setEncryptResult] = useState<EncryptArchiveResult | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Decrypt state
  const [envelopeInput, setEnvelopeInput] = useState<string>('');
  const [decryptPassphrase, setDecryptPassphrase] = useState<string>('');
  const [decryptSessionKey, setDecryptSessionKey] = useState<string>('');
  const [isDecrypting, setIsDecrypting] = useState<boolean>(false);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [decryptResult, setDecryptResult] = useState<DecryptArchiveResult | null>(null);

  const { user } = useFirebaseAuth();
  const [cloudManifests, setCloudManifests] = useState<SyncedArchiveManifest[]>([]);

  const rawFileInputRef = useRef<HTMLInputElement | null>(null);
  const encFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!user || !user.emailVerified) {
      setCloudManifests([]);
      return;
    }
    return subscribeArchiveManifests(user.uid, (manifests) => {
      setCloudManifests(manifests);
    });
  }, [user]);

  const parsedEnvelopeMeta = useMemo<ForensicEncryptedArchiveEnvelope | null>(() => {
    if (!envelopeInput.trim()) return null;
    try {
      const parsed = JSON.parse(envelopeInput) as ForensicEncryptedArchiveEnvelope;
      if (parsed && parsed.format === 'POWERSTAGE_AES256GCM_ARCHIVE_V1') {
        return parsed;
      }
    } catch {
      // invalid json while typing
    }
    return null;
  }, [envelopeInput]);

  const handleCopy = (label: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleUploadSourceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    setUploadedFileName(file.name);
    setUploadedFileMime(file.type || 'application/octet-stream');
    setUploadedFileBytes(new Uint8Array(buf));
    setSourceType('file');
    setEncryptError(null);
    e.target.value = '';
  };

  const handleUploadEncryptedArchive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setEnvelopeInput(text);
    setDecryptError(null);
    setDecryptResult(null);
    e.target.value = '';
  };

  const handleEncrypt = async () => {
    setEncryptError(null);
    setEncryptResult(null);
    setIsEncrypting(true);
    try {
      let targetName = uploadedFileName;
      let targetMime = uploadedFileMime;
      let targetBytes = uploadedFileBytes;

      if (sourceType === 'rule702') {
        const payload = onGenerateRule702Payload?.();
        if (!payload) {
          throw new Error('Mount a SQLite forensic database first or switch to Upload Evidence File.');
        }
        targetName = payload.fileName;
        targetMime = 'application/json';
        targetBytes = payload.bytes;
      }

      if (!targetBytes || !targetName) {
        throw new Error('Select a Rule 702 Audit Report or upload a local evidence file to encrypt.');
      }

      const result = await encryptForensicArchive({
        plaintextBytes: targetBytes,
        fileName: targetName,
        mimeType: targetMime,
        caseNumber,
        mode: keyMode,
        passphrase: keyMode === 'passphrase' ? passphrase : undefined,
        sessionKey: keyMode === 'session_key' ? sessionKey : undefined,
      });

      setEncryptResult(result);
      if (user && user.emailVerified) {
        const normalizedKdf =
          result.envelope.kdf === 'HKDF-SHA256-SESSION' ? 'HKDF-SHA256' : 'PBKDF2-SHA256+HKDF-SHA256';
        void saveArchiveManifest(user.uid, {
          id: `arch_${Date.now()}_${result.envelope.plaintextSha256.slice(0, 8)}`,
          caseNumber,
          fileName: result.envelope.fileName,
          mimeType: result.envelope.mimeType,
          plaintextSha256: result.envelope.plaintextSha256,
          plaintextBytes: result.envelope.plaintextBytes,
          ciphertextBytes: result.envelope.ciphertextB64u.length,
          kdf: normalizedKdf,
          aad: result.envelope.aad,
          createdAtUtc: result.envelope.createdAtUtc,
        });
      }
      onLogTelemetry?.(
        'success',
        `Sealed encrypted evidence archive ${targetName}.psenc.json (${result.envelope.kdf}, AES-256-GCM)`,
        `webcrypto aes-256-gcm --aad "${result.envelope.aad}"`
      );
    } catch (err) {
      setEncryptError(err instanceof Error ? err.message : 'Encryption failed.');
    } finally {
      setIsEncrypting(false);
    }
  };

  const handleDownloadEncryptedEnvelope = () => {
    if (!encryptResult) return;
    const bytes = new TextEncoder().encode(encryptResult.envelopeJson);
    const clean = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(clean).set(bytes);
    const blob = new Blob([clean], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${encryptResult.envelope.fileName}.psenc.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendToDecryptTab = () => {
    if (!encryptResult) return;
    setEnvelopeInput(encryptResult.envelopeJson);
    if (encryptResult.envelope.kdf === 'PBKDF2-SHA256+HKDF-SHA256') {
      setDecryptPassphrase(passphrase);
    } else if (encryptResult.generatedSessionKey) {
      setDecryptSessionKey(encryptResult.generatedSessionKey);
    }
    setDecryptError(null);
    setDecryptResult(null);
    setActiveTab('decrypt');
  };

  const handleDecrypt = async () => {
    setDecryptError(null);
    setDecryptResult(null);
    setIsDecrypting(true);
    try {
      const res = await decryptForensicArchive({
        envelopeJson: envelopeInput,
        passphrase: decryptPassphrase,
        sessionKey: decryptSessionKey,
      });
      setDecryptResult(res);
      onLogTelemetry?.(
        res.sha256Verified ? 'success' : 'warn',
        `Decrypted ${res.envelope.fileName} (${res.plaintextBytes.byteLength} B). GCM Tag Valid · SHA-256 ${
          res.sha256Verified ? 'VERIFIED' : 'MISMATCH'
        }`
      );
    } catch (err) {
      setDecryptError(err instanceof Error ? err.message : 'Decryption failed.');
    } finally {
      setIsDecrypting(false);
    }
  };

  const handleDownloadDecryptedFile = () => {
    if (!decryptResult) return;
    const clean = new ArrayBuffer(decryptResult.plaintextBytes.byteLength);
    new Uint8Array(clean).set(decryptResult.plaintextBytes);
    const blob = new Blob([clean], { type: decryptResult.envelope.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = decryptResult.envelope.fileName || 'decrypted_evidence.bin';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-2xl border p-4 space-y-4 bg-white border-emerald-200 text-slate-900 shadow-sm">
      <input ref={rawFileInputRef} type="file" onChange={handleUploadSourceFile} className="hidden" />
      <input
        ref={encFileInputRef}
        type="file"
        accept=".json,.psenc.json"
        onChange={handleUploadEncryptedArchive}
        className="hidden"
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-mono text-emerald-700 font-bold">
            <ShieldCheck className="w-4 h-4" />
            <span>Evidence Archive Crypto Vault · AES-256-GCM + PBKDF2-SHA256 (310k) + HKDF-SHA256</span>
          </div>
          <p className="text-xs text-slate-600">
            Seal exported Rule 702 audit reports or forensic evidence binaries with authenticated WebCrypto symmetric encryption, bound AAD metadata, and SHA-256 plaintext verification.
          </p>
        </div>

        <div className="flex rounded-xl bg-slate-100 p-1 border border-slate-200 text-xs shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('encrypt')}
            className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'encrypt' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Encrypt Package</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('decrypt')}
            className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer transition ${
              activeTab === 'decrypt' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>Decrypt &amp; Verify</span>
          </button>
        </div>
      </div>

      {activeTab === 'encrypt' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left 6 Cols: Source & KDF Key Controls */}
          <div className="lg:col-span-6 space-y-3 text-xs">
            {/* Payload Source Selector */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="font-mono text-[11px] uppercase text-slate-500 font-bold">
                1. Evidence Payload Source
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSourceType('rule702')}
                  className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                    sourceType === 'rule702'
                      ? 'bg-purple-50 border-purple-300 text-purple-900'
                      : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <FileCode className="w-3.5 h-3.5 text-purple-600" />
                    <span>Rule 702 Audit JSON</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">Live SQLite WASM report</div>
                </button>

                <button
                  type="button"
                  onClick={() => rawFileInputRef.current?.click()}
                  className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                    sourceType === 'file'
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <UploadCloud className="w-3.5 h-3.5 text-amber-600" />
                    <span>Any Evidence File</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                    {uploadedFileName ? `${uploadedFileName} (${uploadedFileBytes?.byteLength.toLocaleString()} B)` : '.db, .ufd, .json, .csv, .bin'}
                  </div>
                </button>
              </div>
            </div>

            {/* Key Generation & KDF Mode */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="font-mono text-[11px] uppercase text-slate-500 font-bold">
                2. Encryption Key Derivation (PBKDF2 / HKDF)
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKeyMode('passphrase')}
                  className={`px-3 py-2 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                    keyMode === 'passphrase'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  User Passphrase (PBKDF2 + HKDF)
                </button>
                <button
                  type="button"
                  onClick={() => setKeyMode('session_key')}
                  className={`px-3 py-2 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
                    keyMode === 'session_key'
                      ? 'bg-blue-50 border-blue-300 text-blue-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Generated 256-Bit Key (HKDF)
                </button>
              </div>

              {keyMode === 'passphrase' ? (
                <div className="space-y-1.5">
                  <label className="text-[11px] text-slate-600 block">
                    Examiner Passphrase (min. 8 chars · 310,000 PBKDF2-SHA256 iterations → HKDF-SHA256)
                  </label>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Enter strong evidence sealing passphrase..."
                    className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] text-slate-600">
                      CSPRNG 256-Bit Session Key (PSKEY1)
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSessionKey(generateForensicSessionKey())}
                        className="text-[11px] text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Regenerate Key</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy('sessionKey', sessionKey)}
                        className="text-[11px] text-emerald-700 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        {copiedField === 'sessionKey' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedField === 'sessionKey' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={sessionKey}
                    onChange={(e) => setSessionKey(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-blue-700 focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              <button
                type="button"
                disabled={isEncrypting}
                onClick={handleEncrypt}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{isEncrypting ? 'Deriving Keys & Sealing AES-256-GCM...' : 'Encrypt & Seal Evidence Archive'}</span>
              </button>

              {encryptError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{encryptError}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right 6 Cols: Encrypted Envelope Output */}
          <div className="lg:col-span-6 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs font-mono tabular-nums">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-bold text-emerald-700 flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5" />
                <span>Authenticated Envelope Output (.psenc.json)</span>
              </span>
              {encryptResult && (
                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px]">
                  GCM TAG 128-BIT
                </span>
              )}
            </div>

            {!encryptResult ? (
              <div className="py-10 text-center text-slate-500 font-sans text-xs space-y-1.5">
                <Lock className="w-6 h-6 mx-auto text-slate-400" />
                <div>Select a source payload and encrypt to generate a verifiable `POWERSTAGE_AES256GCM_ARCHIVE_V1` envelope.</div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <span className="text-slate-500 block">Original Artifact</span>
                    <span className="text-slate-900 font-bold truncate block">{encryptResult.envelope.fileName}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <span className="text-slate-500 block">Key Derivation (KDF)</span>
                    <span className="text-blue-700 font-bold truncate block">{encryptResult.envelope.kdf}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200 col-span-2">
                    <span className="text-slate-500 block">Authenticated AAD Binding</span>
                    <span className="text-amber-700 truncate block">{encryptResult.envelope.aad}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200 col-span-2">
                    <span className="text-slate-500 block">Plaintext SHA-256 Digest</span>
                    <span className="text-emerald-700 truncate block">{encryptResult.envelope.plaintextSha256}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadEncryptedEnvelope}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-sans font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download .psenc.json</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy('envelopeJson', encryptResult.envelopeJson)}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-sans font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedField === 'envelopeJson' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedField === 'envelopeJson' ? 'Copied JSON' : 'Copy Envelope'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSendToDecryptTab}
                    className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 font-sans font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Test Decrypt Archive</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left 6 Cols: Envelope Loader & Credentials */}
          <div className="lg:col-span-6 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <label className="font-mono text-[11px] uppercase text-slate-500 font-bold">
                1. Encrypted Archive (.psenc.json)
              </label>
              <button
                type="button"
                onClick={() => encFileInputRef.current?.click()}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-blue-700 border border-slate-200 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>Load .psenc.json File</span>
              </button>
            </div>

            <textarea
              value={envelopeInput}
              onChange={(e) => setEnvelopeInput(e.target.value)}
              rows={5}
              placeholder='Paste POWERSTAGE_AES256GCM_ARCHIVE_V1 JSON envelope or click "Load .psenc.json File"...'
              className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 focus:outline-none focus:border-blue-500"
            />

            {parsedEnvelopeMeta && (
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Target File:</span>
                  <span className="text-slate-900 font-bold">{parsedEnvelopeMeta.fileName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Detected KDF:</span>
                  <span className="text-blue-700 font-bold">{parsedEnvelopeMeta.kdf}</span>
                </div>
              </div>
            )}

            {(!parsedEnvelopeMeta || parsedEnvelopeMeta.kdf === 'PBKDF2-SHA256+HKDF-SHA256') && (
              <div className="space-y-1">
                <label className="text-[11px] text-slate-600 block">
                  Passphrase (PBKDF2-SHA256 + HKDF-SHA256)
                </label>
                <input
                  type="password"
                  value={decryptPassphrase}
                  onChange={(e) => setDecryptPassphrase(e.target.value)}
                  placeholder="Enter archive sealing passphrase..."
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            {(!parsedEnvelopeMeta || parsedEnvelopeMeta.kdf === 'HKDF-SHA256-SESSION') && (
              <div className="space-y-1">
                <label className="text-[11px] text-slate-600 block">
                  256-Bit Session Key (PSKEY1....)
                </label>
                <input
                  type="text"
                  value={decryptSessionKey}
                  onChange={(e) => setDecryptSessionKey(e.target.value)}
                  placeholder="PSKEY1...."
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono text-[11px] text-blue-700 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            <button
              type="button"
              disabled={isDecrypting || !envelopeInput.trim()}
              onClick={handleDecrypt}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{isDecrypting ? 'Verifying GCM Tag & Decrypting...' : 'Decrypt & Verify Integrity'}</span>
            </button>

            {decryptError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{decryptError}</span>
              </div>
            )}
          </div>

          {/* Right 6 Cols: Verified Decrypted Output */}
          <div className="lg:col-span-6 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs font-mono tabular-nums">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <span className="font-bold text-blue-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Decryption &amp; Tamper Audit Result</span>
              </span>
              {decryptResult && (
                <span
                  className={`px-2 py-0.5 rounded text-[10px] border ${
                    decryptResult.sha256Verified
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : 'bg-rose-100 text-rose-800 border-rose-200'
                  }`}
                >
                  {decryptResult.sha256Verified ? 'GCM + SHA-256 VERIFIED' : 'SHA-256 MISMATCH'}
                </span>
              )}
            </div>

            {!decryptResult ? (
              <div className="py-10 text-center text-slate-500 font-sans text-xs space-y-1.5">
                <Unlock className="w-6 h-6 mx-auto text-slate-400" />
                <div>Load an encrypted `.psenc.json` archive and supply the passphrase or `PSKEY1` session key.</div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <span className="text-slate-500 block">Recovered File</span>
                    <span className="text-slate-900 font-bold truncate block">{decryptResult.envelope.fileName}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200">
                    <span className="text-slate-500 block">Decrypted Size</span>
                    <span className="text-emerald-700 font-bold">{decryptResult.plaintextBytes.byteLength.toLocaleString()} bytes</span>
                  </div>
                  <div className="p-2 rounded-lg bg-white border border-slate-200 col-span-2">
                    <span className="text-slate-500 block">Verified Plaintext SHA-256</span>
                    <span className="text-emerald-700 truncate block">{decryptResult.computedPlaintextSha256}</span>
                  </div>
                </div>

                {decryptResult.plaintextTextPreview !== null && (
                  <pre className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-800 max-h-40 overflow-y-auto whitespace-pre-wrap break-all">
                    {decryptResult.plaintextTextPreview}
                  </pre>
                )}

                <button
                  type="button"
                  onClick={handleDownloadDecryptedFile}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-sans font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Decrypted {decryptResult.envelope.fileName}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cloud Chain-of-Custody Manifest Ledger */}
      {user && user.emailVerified && cloudManifests.length > 0 && (
        <div className="pt-3 border-t border-slate-200 space-y-2 text-xs font-mono">
          <div className="flex items-center justify-between text-emerald-700 font-bold">
            <span className="flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5" />
              <span>Synced Archive Chain-of-Custody Manifests ({cloudManifests.length})</span>
            </span>
            <span className="text-[10px] text-slate-500 font-normal">Firestore Authenticated Ledger</span>
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1.5">
            {cloudManifests.map((m) => (
              <div
                key={m.id}
                className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0">
                  <div className="text-slate-900 font-bold truncate">
                    {m.fileName} · {m.caseNumber}
                  </div>
                  <div className="text-slate-500 truncate">
                    SHA-256 {m.plaintextSha256.slice(0, 16)}… · {m.kdf} · {m.plaintextBytes.toLocaleString()} B
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void deleteArchiveManifest(m.id)}
                  title="Delete cloud manifest record"
                  className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
