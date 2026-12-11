/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface AesGcmEnvelope {
  v: 1;
  ivB64: string; // standard base64 12-byte IV
  tagB64: string; // standard base64 16-byte GCM auth tag
  ciphertextB64: string; // standard base64 ciphertext
}

export interface LegacyAesGcmEnvelope {
  enc: 'AES-256-GCM';
  ts: number;
  nonce: string;
  iv: string;
  ct: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.trim();
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function base64UrlToBytes(b64Url: string): Uint8Array {
  const padded =
    b64Url.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((b64Url.length + 3) % 4);
  return base64ToBytes(padded);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '').replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error('AES-256 key must be exactly 64 hex characters (32 bytes).');
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function generateAes256KeyHex(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function importAesGcmKey(keyHex: string, usages: KeyUsage[]): Promise<CryptoKey> {
  const raw = hexToBytes(keyHex);
  const copy = new Uint8Array(raw.length);
  copy.set(raw);
  return crypto.subtle.importKey('raw', copy.buffer, { name: 'AES-GCM' }, false, usages);
}

export async function encryptAesGcmEnvelope(
  keyHex: string,
  payload: unknown
): Promise<AesGcmEnvelope> {
  const key = await importAesGcmKey(keyHex, ['encrypt']);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const nonceBytes = new Uint8Array(12);
  crypto.getRandomValues(nonceBytes);
  const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const ts = Date.now();

  const innerObj =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? { ...(payload as Record<string, unknown>), ts, nonce }
      : { data: payload, ts, nonce };

  const encoded = new TextEncoder().encode(JSON.stringify(innerObj));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer, tagLength: 128 },
    key,
    encoded
  );

  // WebCrypto appends the 16-byte GCM auth tag at the end of ciphertext
  const sealed = new Uint8Array(encryptedBuf);
  const tagLen = 16;
  const ciphertext = sealed.subarray(0, sealed.length - tagLen);
  const tag = sealed.subarray(sealed.length - tagLen);

  return {
    v: 1,
    ivB64: bytesToBase64(iv),
    tagB64: bytesToBase64(tag),
    ciphertextB64: bytesToBase64(ciphertext),
  };
}

const seenServerNonces = new Map<string, number>();

export async function decryptAesGcmEnvelope<T = Record<string, any>>(
  keyHex: string,
  envelope: AesGcmEnvelope | LegacyAesGcmEnvelope,
  maxSkewMs = 60_000
): Promise<T> {
  const now = Date.now();
  for (const [k, exp] of seenServerNonces.entries()) {
    if (exp < now) seenServerNonces.delete(k);
  }

  const key = await importAesGcmKey(keyHex, ['decrypt']);

  // Standard v1 envelope used by PowerStage Bridge, CLI, and Kotlin Agent
  if (envelope && 'v' in envelope && envelope.v === 1) {
    const iv = base64ToBytes(String(envelope.ivB64 || ''));
    const tag = base64ToBytes(String(envelope.tagB64 || ''));
    const ct = base64ToBytes(String(envelope.ciphertextB64 || ''));
    const combined = new Uint8Array(ct.length + tag.length);
    combined.set(ct, 0);
    combined.set(tag, ct.length);

    const ivCopy = new Uint8Array(iv.length);
    ivCopy.set(iv);

    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivCopy.buffer, tagLength: 128 },
      key,
      combined.buffer
    );

    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as Record<string, any>;
    if (typeof parsed.ts !== 'number' || Math.abs(now - parsed.ts) > maxSkewMs) {
      throw new Error('Encrypted packet rejected: timestamp outside 60-second anti-replay window.');
    }
    if (!parsed.nonce || typeof parsed.nonce !== 'string') {
      throw new Error('Encrypted packet rejected: missing replay nonce.');
    }
    if (seenServerNonces.has(parsed.nonce)) {
      throw new Error('Encrypted packet rejected: duplicate replay nonce detected.');
    }
    seenServerNonces.set(parsed.nonce, now + maxSkewMs);
    return parsed as T;
  }

  // Legacy fallback envelope support
  if (envelope && 'enc' in envelope && envelope.enc === 'AES-256-GCM') {
    if (Math.abs(now - Number(envelope.ts || 0)) > maxSkewMs) {
      throw new Error('Encrypted packet rejected: timestamp outside 60-second anti-replay window.');
    }
    if (seenServerNonces.has(envelope.nonce)) {
      throw new Error('Encrypted packet rejected: duplicate replay nonce detected.');
    }
    const iv = base64UrlToBytes(envelope.iv);
    const ct = base64UrlToBytes(envelope.ct);
    const ivCopy = new Uint8Array(iv.length);
    ivCopy.set(iv);
    const ctCopy = new Uint8Array(ct.length);
    ctCopy.set(ct);

    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivCopy.buffer },
      key,
      ctCopy.buffer
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as {
      ts: number;
      nonce: string;
      data: T;
    };
    if (parsed.nonce !== envelope.nonce || parsed.ts !== envelope.ts) {
      throw new Error('Encrypted packet rejected: header/payload binding mismatch.');
    }
    seenServerNonces.set(envelope.nonce, now + maxSkewMs);
    return parsed.data;
  }

  throw new Error('Invalid AES-256-GCM envelope header.');
}
