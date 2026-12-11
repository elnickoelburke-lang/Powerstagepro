/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Forensic Evidence & Rule 702 Audit Archive Authenticated Encryption (WebCrypto).
 * Supports:
 *   1. Passphrase mode: PBKDF2-SHA256 (310,000 iterations) -> HKDF-SHA256 -> AES-256-GCM
 *   2. Session key mode: 256-bit CSPRNG key (`PSKEY1.<b64u>`) -> HKDF-SHA256 -> AES-256-GCM
 * Binds case/filename metadata in AES-GCM Additional Authenticated Data (AAD) and verifies
 * plaintext SHA-256 digest after decryption.
 */

import { bytesToBase64Url, base64UrlToBytes } from './cryptoVendorLicensing';
import { computeSha256Hex } from './ufdStreamVerifier';

export type ArchiveKdfMode = 'PBKDF2-SHA256+HKDF-SHA256' | 'HKDF-SHA256-SESSION';

export interface ForensicEncryptedArchiveEnvelope {
  format: 'POWERSTAGE_AES256GCM_ARCHIVE_V1';
  cipher: 'AES-256-GCM';
  kdf: ArchiveKdfMode;
  pbkdf2Iterations?: number;
  saltB64u: string;
  hkdfSaltB64u: string;
  ivB64u: string;
  aad: string;
  fileName: string;
  mimeType: string;
  plaintextSha256: string;
  plaintextBytes: number;
  createdAtUtc: string;
  ciphertextB64u: string;
}

export interface EncryptArchiveResult {
  envelope: ForensicEncryptedArchiveEnvelope;
  envelopeJson: string;
  generatedSessionKey?: string;
}

export interface DecryptArchiveResult {
  plaintextBytes: Uint8Array;
  plaintextTextPreview: string | null;
  sha256Verified: boolean;
  computedPlaintextSha256: string;
  envelope: ForensicEncryptedArchiveEnvelope;
}

const DEFAULT_PBKDF2_ITERATIONS = 310_000;
const SESSION_KEY_PREFIX = 'PSKEY1.';

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

export function generateForensicSessionKey(): string {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return `${SESSION_KEY_PREFIX}${bytesToBase64Url(raw)}`;
}

async function deriveAesGcmKeyFromPassphrase(
  passphrase: string,
  pbkdf2Salt: Uint8Array,
  hkdfSalt: Uint8Array,
  iterations: number,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const passBytes = new TextEncoder().encode(passphrase);
  const pbkdf2BaseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(passBytes),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const intermediateBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(pbkdf2Salt),
      iterations,
      hash: 'SHA-256',
    },
    pbkdf2BaseKey,
    256
  );

  const hkdfBaseKey = await crypto.subtle.importKey(
    'raw',
    intermediateBits,
    { name: 'HKDF' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      salt: toArrayBuffer(hkdfSalt),
      info: new TextEncoder().encode('PowerStage-ForensicArchive-Passphrase-AES256GCM-v1'),
      hash: 'SHA-256',
    },
    hkdfBaseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

async function deriveAesGcmKeyFromSessionKey(
  sessionKeyToken: string,
  hkdfSalt: Uint8Array,
  usage: 'encrypt' | 'decrypt'
): Promise<CryptoKey> {
  const clean = sessionKeyToken.trim();
  const rawB64u = clean.startsWith(SESSION_KEY_PREFIX)
    ? clean.slice(SESSION_KEY_PREFIX.length)
    : clean;

  const keyBytes = base64UrlToBytes(rawB64u);
  if (keyBytes.byteLength !== 32) {
    throw new Error(`Invalid 256-bit session key length (${keyBytes.byteLength} bytes; expected 32 bytes).`);
  }

  const hkdfBaseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HKDF' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      salt: toArrayBuffer(hkdfSalt),
      info: new TextEncoder().encode('PowerStage-ForensicArchive-SessionKey-AES256GCM-v1'),
      hash: 'SHA-256',
    },
    hkdfBaseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

export async function encryptForensicArchive(params: {
  plaintextBytes: Uint8Array;
  fileName: string;
  mimeType?: string;
  caseNumber?: string;
  mode: 'passphrase' | 'session_key';
  passphrase?: string;
  sessionKey?: string;
}): Promise<EncryptArchiveResult> {
  const { plaintextBytes, fileName, mimeType = 'application/json', caseNumber = 'UNSPECIFIED', mode } = params;

  const plaintextSha256 = await computeSha256Hex(plaintextBytes);
  const createdAtUtc = new Date().toISOString();
  const pbkdf2Salt = crypto.getRandomValues(new Uint8Array(16));
  const hkdfSalt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = `PowerStage|${caseNumber}|${fileName}|${createdAtUtc}`;

  let aesKey: CryptoKey;
  let kdfMode: ArchiveKdfMode;
  let pbkdf2Iterations: number | undefined;
  let generatedSessionKey: string | undefined;

  if (mode === 'passphrase') {
    const pass = (params.passphrase || '').trim();
    if (pass.length < 8) {
      throw new Error('Passphrase must be at least 8 characters to derive PBKDF2-SHA256 encryption key.');
    }
    pbkdf2Iterations = DEFAULT_PBKDF2_ITERATIONS;
    kdfMode = 'PBKDF2-SHA256+HKDF-SHA256';
    aesKey = await deriveAesGcmKeyFromPassphrase(pass, pbkdf2Salt, hkdfSalt, pbkdf2Iterations, 'encrypt');
  } else {
    const sessionKey = (params.sessionKey || '').trim() || generateForensicSessionKey();
    generatedSessionKey = sessionKey;
    kdfMode = 'HKDF-SHA256-SESSION';
    aesKey = await deriveAesGcmKeyFromSessionKey(sessionKey, hkdfSalt, 'encrypt');
  }

  const cipherBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(new TextEncoder().encode(aad)),
      tagLength: 128,
    },
    aesKey,
    toArrayBuffer(plaintextBytes)
  );

  const envelope: ForensicEncryptedArchiveEnvelope = {
    format: 'POWERSTAGE_AES256GCM_ARCHIVE_V1',
    cipher: 'AES-256-GCM',
    kdf: kdfMode,
    ...(pbkdf2Iterations ? { pbkdf2Iterations } : {}),
    saltB64u: bytesToBase64Url(pbkdf2Salt),
    hkdfSaltB64u: bytesToBase64Url(hkdfSalt),
    ivB64u: bytesToBase64Url(iv),
    aad,
    fileName,
    mimeType,
    plaintextSha256,
    plaintextBytes: plaintextBytes.byteLength,
    createdAtUtc,
    ciphertextB64u: bytesToBase64Url(new Uint8Array(cipherBuffer)),
  };

  return {
    envelope,
    envelopeJson: JSON.stringify(envelope, null, 2),
    generatedSessionKey,
  };
}

export async function decryptForensicArchive(params: {
  envelopeJson: string;
  passphrase?: string;
  sessionKey?: string;
}): Promise<DecryptArchiveResult> {
  let envelope: ForensicEncryptedArchiveEnvelope;
  try {
    envelope = JSON.parse(params.envelopeJson) as ForensicEncryptedArchiveEnvelope;
  } catch {
    throw new Error('Invalid JSON structure: could not parse encrypted archive envelope.');
  }

  if (
    envelope.format !== 'POWERSTAGE_AES256GCM_ARCHIVE_V1' ||
    envelope.cipher !== 'AES-256-GCM' ||
    !envelope.ivB64u ||
    !envelope.hkdfSaltB64u ||
    !envelope.ciphertextB64u
  ) {
    throw new Error('Unsupported archive envelope format or missing AES-256-GCM metadata fields.');
  }

  const hkdfSalt = base64UrlToBytes(envelope.hkdfSaltB64u);
  const iv = base64UrlToBytes(envelope.ivB64u);
  const ciphertext = base64UrlToBytes(envelope.ciphertextB64u);

  let aesKey: CryptoKey;
  if (envelope.kdf === 'PBKDF2-SHA256+HKDF-SHA256') {
    const pass = (params.passphrase || '').trim();
    if (!pass) {
      throw new Error('This archive requires a passphrase (PBKDF2-SHA256 + HKDF-SHA256).');
    }
    const pbkdf2Salt = base64UrlToBytes(envelope.saltB64u);
    const iterations = envelope.pbkdf2Iterations || DEFAULT_PBKDF2_ITERATIONS;
    aesKey = await deriveAesGcmKeyFromPassphrase(pass, pbkdf2Salt, hkdfSalt, iterations, 'decrypt');
  } else if (envelope.kdf === 'HKDF-SHA256-SESSION') {
    const sk = (params.sessionKey || '').trim();
    if (!sk) {
      throw new Error('This archive requires the 256-bit HKDF Session Key (PSKEY1...).');
    }
    aesKey = await deriveAesGcmKeyFromSessionKey(sk, hkdfSalt, 'decrypt');
  } else {
    throw new Error(`Unsupported KDF mode "${String(envelope.kdf)}".`);
  }

  let plainBuffer: ArrayBuffer;
  try {
    plainBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(new TextEncoder().encode(envelope.aad || '')),
        tagLength: 128,
      },
      aesKey,
      toArrayBuffer(ciphertext)
    );
  } catch {
    throw new Error(
      'AES-256-GCM authentication tag verification failed: incorrect passphrase/session key or tampered archive metadata/ciphertext.'
    );
  }

  const plaintextBytes = new Uint8Array(plainBuffer);
  const computedPlaintextSha256 = await computeSha256Hex(plaintextBytes);
  const sha256Verified = computedPlaintextSha256 === envelope.plaintextSha256;

  let plaintextTextPreview: string | null = null;
  if (
    envelope.mimeType.includes('json') ||
    envelope.mimeType.includes('text') ||
    envelope.mimeType.includes('csv') ||
    /\.(json|csv|txt|xml|sql|ufd)$/i.test(envelope.fileName)
  ) {
    try {
      const decoded = new TextDecoder('utf-8', { fatal: false }).decode(plaintextBytes);
      plaintextTextPreview = decoded.slice(0, 12000);
    } catch {
      plaintextTextPreview = null;
    }
  }

  return {
    plaintextBytes,
    plaintextTextPreview,
    sha256Verified,
    computedPlaintextSha256,
    envelope,
  };
}
