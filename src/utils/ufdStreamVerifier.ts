/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface EvidencePartitionChunk {
  index: number;
  partitionPath: string;
  label: string;
  offsetBytes: number;
  byteLength: number;
  chunkSha256: string;
  data: Uint8Array;
}

export interface ParsedUfdManifest {
  version: string;
  caseNumber: string;
  imei: string;
  extractionFile: string;
  totalSizeBytes: number;
  expectedSha256: string;
  expectedMd5: string;
  status: string;
}

export interface StreamVerificationResult {
  passed: boolean;
  calculatedSha256: string;
  calculatedMd5: string;
  manifestSha256: string;
  manifestMd5: string;
  actualBytes: number;
  expectedBytes: number;
  sha256Match: boolean;
  md5Match: boolean;
  byteCountMatch: boolean;
  bitDiffCount: number;
  verifiedAtIso: string;
  chunksVerified: number;
}

/**
 * Pure RFC 1321 MD5 implementation over Uint8Array so Cellebrite legacy MD5
 * checksums in .UFD manifests are 100% mathematically genuine to the byte stream.
 */
export function computeMd5Hex(input: Uint8Array): string {
  const K = new Uint32Array([
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
    0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
    0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
    0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
    0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
    0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
    0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
    0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
    0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391
  ]);

  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];

  const origLen = input.length;
  const bitLenLo = (origLen * 8) >>> 0;
  const bitLenHi = Math.floor((origLen * 8) / 0x100000000) >>> 0;

  const padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
  const totalLen = origLen + 1 + padLen + 8;
  const padded = new Uint8Array(totalLen);
  padded.set(input, 0);
  padded[origLen] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, bitLenLo, true);
  view.setUint32(totalLen - 4, bitLenHi, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }

      const sum = (A + F + K[i] + M[g]) >>> 0;
      const rotated = ((sum << S[i]) | (sum >>> (32 - S[i]))) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotated) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);

  return Array.from(out)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes genuine SHA-256 hex digest using browser WebCrypto SubtleCrypto API.
 */
export async function computeSha256Hex(input: Uint8Array | ArrayBuffer): Promise<string> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  // Copy into a clean ArrayBuffer to satisfy strict BufferSource typing
  const cleanBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(cleanBuffer).set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', cleanBuffer);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes URL-safe Base64 SHA-256 (without '=' padding) used by Android Enterprise
 * PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM & PACKAGE_CHECKSUM.
 */
export async function computeUrlSafeBase64Sha256(input: Uint8Array | ArrayBuffer): Promise<string> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const cleanBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(cleanBuffer).set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', cleanBuffer);
  const hashBytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < hashBytes.length; i++) {
    binary += String.fromCharCode(hashBytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Parses a Cellebrite .UFD INI manifest string and extracts expected hashes & byte size.
 */
export function parseUfdManifest(ufdText: string): ParsedUfdManifest {
  const lines = ufdText.split(/\r?\n/);
  let currentSection = '';
  let lastAlgorithm = '';

  const parsed: ParsedUfdManifest = {
    version: '',
    caseNumber: '',
    imei: '',
    extractionFile: '',
    totalSizeBytes: 0,
    expectedSha256: '',
    expectedMd5: '',
    status: ''
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;

    if (line.startsWith('[') && line.endsWith(']')) {
      currentSection = line.slice(1, -1).toLowerCase();
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;

    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();

    if (currentSection === 'general' && key === 'Version') {
      parsed.version = val;
    } else if (currentSection === 'session' && key === 'CaseNumber') {
      parsed.caseNumber = val;
    } else if (currentSection === 'deviceinformation' && key === 'IMEI') {
      parsed.imei = val;
    } else if (currentSection === 'files') {
      if (key === 'ExtractionFile') parsed.extractionFile = val;
      if (key === 'TotalSizeBytes') parsed.totalSizeBytes = parseInt(val, 10) || 0;
    } else if (currentSection === 'hash') {
      if (key.toLowerCase().startsWith('algorithm')) {
        lastAlgorithm = val.toUpperCase();
      } else if (key === 'Value') {
        if (lastAlgorithm.includes('256') || (!parsed.expectedSha256 && val.length === 64)) {
          parsed.expectedSha256 = val.toLowerCase();
        } else if (lastAlgorithm.includes('MD5') || val.length === 32) {
          parsed.expectedMd5 = val.toLowerCase();
        }
      }
    } else if (currentSection === 'verification' && key === 'Status') {
      parsed.status = val;
    }
  }

  return parsed;
}

/**
 * Counts differing bits (Hamming distance) between two hex hashes of equal length.
 */
export function countHexBitDifferences(hexA: string, hexB: string): number {
  const cleanA = hexA.trim().toLowerCase();
  const cleanB = hexB.trim().toLowerCase();
  const len = Math.min(cleanA.length, cleanB.length);
  let diffBits = 0;
  for (let i = 0; i < len; i++) {
    const nibbleA = parseInt(cleanA[i], 16) || 0;
    const nibbleB = parseInt(cleanB[i], 16) || 0;
    let xor = nibbleA ^ nibbleB;
    while (xor > 0) {
      diffBits += xor & 1;
      xor >>= 1;
    }
  }
  return diffBits;
}

/**
 * Validates an acquired evidence stream buffer against a Cellebrite .UFD manifest text.
 */
export async function verifyEvidenceStreamAgainstUfd(
  streamBuffer: Uint8Array,
  ufdManifestText: string,
  chunksCount = 1
): Promise<StreamVerificationResult> {
  const manifest = parseUfdManifest(ufdManifestText);
  const calculatedSha256 = (await computeSha256Hex(streamBuffer)).toLowerCase();
  const calculatedMd5 = computeMd5Hex(streamBuffer).toLowerCase();

  const sha256Match =
    Boolean(manifest.expectedSha256) && calculatedSha256 === manifest.expectedSha256;
  const md5Match =
    !manifest.expectedMd5 || calculatedMd5 === manifest.expectedMd5;
  const byteCountMatch =
    manifest.totalSizeBytes === 0 || streamBuffer.byteLength === manifest.totalSizeBytes;

  const bitDiffCount = manifest.expectedSha256
    ? countHexBitDifferences(calculatedSha256, manifest.expectedSha256)
    : 0;

  return {
    passed: sha256Match && md5Match && byteCountMatch,
    calculatedSha256,
    calculatedMd5,
    manifestSha256: manifest.expectedSha256,
    manifestMd5: manifest.expectedMd5,
    actualBytes: streamBuffer.byteLength,
    expectedBytes: manifest.totalSizeBytes,
    sha256Match,
    md5Match,
    byteCountMatch,
    bitDiffCount,
    verifiedAtIso: new Date().toISOString(),
    chunksVerified: chunksCount
  };
}

/**
 * Streaming FIPS 180-4 SHA-256 incremental hasher for constant-RAM hashing of 64GB–256GB+ files.
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

export class IncrementalSha256 {
  private h0 = 0x6a09e667;
  private h1 = 0xbb67ae85;
  private h2 = 0x3c6ef372;
  private h3 = 0xa54ff53a;
  private h4 = 0x510e527f;
  private h5 = 0x9b05688c;
  private h6 = 0x1f83d9ab;
  private h7 = 0x5be0cd19;
  private block = new Uint8Array(64);
  private blockLen = 0;
  private totalBytes = 0n;
  private w = new Uint32Array(64);

  private compress(chunk: Uint8Array, offset: number): void {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const p = offset + i * 4;
      w[i] = ((chunk[p] << 24) | (chunk[p + 1] << 16) | (chunk[p + 2] << 8) | chunk[p + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = this.h0;
    let b = this.h1;
    let c = this.h2;
    let d = this.h3;
    let e = this.h4;
    let f = this.h5;
    let g = this.h6;
    let h = this.h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h0 = (this.h0 + a) >>> 0;
    this.h1 = (this.h1 + b) >>> 0;
    this.h2 = (this.h2 + c) >>> 0;
    this.h3 = (this.h3 + d) >>> 0;
    this.h4 = (this.h4 + e) >>> 0;
    this.h5 = (this.h5 + f) >>> 0;
    this.h6 = (this.h6 + g) >>> 0;
    this.h7 = (this.h7 + h) >>> 0;
  }

  public update(data: Uint8Array): void {
    const len = data.length;
    if (len === 0) return;
    this.totalBytes += BigInt(len);
    let pos = 0;

    if (this.blockLen > 0) {
      const needed = 64 - this.blockLen;
      const copyLen = Math.min(needed, len);
      this.block.set(data.subarray(0, copyLen), this.blockLen);
      this.blockLen += copyLen;
      pos += copyLen;
      if (this.blockLen === 64) {
        this.compress(this.block, 0);
        this.blockLen = 0;
      }
    }

    while (pos + 64 <= len) {
      this.compress(data, pos);
      pos += 64;
    }

    if (pos < len) {
      this.block.set(data.subarray(pos), 0);
      this.blockLen = len - pos;
    }
  }

  public digestHex(): string {
    const padBuf = new Uint8Array(this.blockLen < 56 ? 64 : 128);
    padBuf.set(this.block.subarray(0, this.blockLen), 0);
    padBuf[this.blockLen] = 0x80;

    const bitLen = this.totalBytes * 8n;
    const view = new DataView(padBuf.buffer);
    view.setUint32(padBuf.length - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
    view.setUint32(padBuf.length - 4, Number(bitLen & 0xffffffffn), false);

    for (let off = 0; off < padBuf.length; off += 64) {
      this.compress(padBuf, off);
    }

    const words = [this.h0, this.h1, this.h2, this.h3, this.h4, this.h5, this.h6, this.h7];
    return words.map(w => w.toString(16).padStart(8, '0')).join('');
  }
}

/**
 * Streaming RFC 1321 MD5 incremental hasher for constant-RAM hashing of 64GB–256GB+ files.
 */
const MD5_K = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
  0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
  0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
  0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
  0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
  0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
  0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
  0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
  0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391
]);

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
];

export class IncrementalMd5 {
  private a0 = 0x67452301;
  private b0 = 0xefcdab89;
  private c0 = 0x98badcfe;
  private d0 = 0x10325476;
  private block = new Uint8Array(64);
  private blockLen = 0;
  private totalBytes = 0n;
  private M = new Uint32Array(16);

  private compress(chunk: Uint8Array, offset: number): void {
    const M = this.M;
    for (let j = 0; j < 16; j++) {
      const p = offset + j * 4;
      M[j] = (chunk[p] | (chunk[p + 1] << 8) | (chunk[p + 2] << 16) | (chunk[p + 3] << 24)) >>> 0;
    }

    let A = this.a0;
    let B = this.b0;
    let C = this.c0;
    let D = this.d0;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }

      const sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      const rotated = ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]))) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotated) >>> 0;
    }

    this.a0 = (this.a0 + A) >>> 0;
    this.b0 = (this.b0 + B) >>> 0;
    this.c0 = (this.c0 + C) >>> 0;
    this.d0 = (this.d0 + D) >>> 0;
  }

  public update(data: Uint8Array): void {
    const len = data.length;
    if (len === 0) return;
    this.totalBytes += BigInt(len);
    let pos = 0;

    if (this.blockLen > 0) {
      const needed = 64 - this.blockLen;
      const copyLen = Math.min(needed, len);
      this.block.set(data.subarray(0, copyLen), this.blockLen);
      this.blockLen += copyLen;
      pos += copyLen;
      if (this.blockLen === 64) {
        this.compress(this.block, 0);
        this.blockLen = 0;
      }
    }

    while (pos + 64 <= len) {
      this.compress(data, pos);
      pos += 64;
    }

    if (pos < len) {
      this.block.set(data.subarray(pos), 0);
      this.blockLen = len - pos;
    }
  }

  public digestHex(): string {
    const padBuf = new Uint8Array(this.blockLen < 56 ? 64 : 128);
    padBuf.set(this.block.subarray(0, this.blockLen), 0);
    padBuf[this.blockLen] = 0x80;

    const bitLen = this.totalBytes * 8n;
    const view = new DataView(padBuf.buffer);
    view.setUint32(padBuf.length - 8, Number(bitLen & 0xffffffffn), true);
    view.setUint32(padBuf.length - 4, Number((bitLen >> 32n) & 0xffffffffn), true);

    for (let off = 0; off < padBuf.length; off += 64) {
      this.compress(padBuf, off);
    }

    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, this.a0, true);
    outView.setUint32(4, this.b0, true);
    outView.setUint32(8, this.c0, true);
    outView.setUint32(12, this.d0, true);
    return Array.from(out).map(b => b.toString(16).padStart(2, '0')).join('');
  }
}

/**
 * Constant-RAM streaming verifier for multi-gigabyte (64GB–256GB+) File handles.
 * Delegates incremental FIPS 180-4 SHA-256 + RFC 1321 MD5 hashing to an off-thread
 * WebWorker (hashStreamWorker.ts) when supported, with automatic inline fallback.
 */
export async function verifyFileStreamAgainstUfd(
  file: File,
  ufdManifestText: string,
  options?: {
    chunkSizeBytes?: number;
    onProgress?: (info: { bytesProcessed: number; totalBytes: number; percent: number; speedMBps: number }) => void;
  }
): Promise<StreamVerificationResult> {
  if (typeof Worker !== 'undefined') {
    try {
      return await new Promise<StreamVerificationResult>((resolve, reject) => {
        const worker = new Worker(new URL('./hashStreamWorker.ts', import.meta.url), { type: 'module' });
        const taskId = typeof crypto !== 'undefined' && crypto.randomUUID
          ? `hash-${crypto.randomUUID()}`
          : `hash-${Date.now()}-${performance.now()}`;

        worker.onmessage = (ev: MessageEvent) => {
          const msg = ev.data;
          if (!msg || msg.taskId !== taskId) return;
          if (msg.type === 'PROGRESS') {
            options?.onProgress?.({
              bytesProcessed: msg.bytesProcessed,
              totalBytes: msg.totalBytes,
              percent: msg.percent,
              speedMBps: msg.speedMBps
            });
          } else if (msg.type === 'RESULT') {
            worker.terminate();
            resolve(msg.result);
          } else if (msg.type === 'ERROR') {
            worker.terminate();
            reject(new Error(msg.message || 'Worker stream verification error'));
          }
        };

        worker.onerror = (err) => {
          worker.terminate();
          reject(err instanceof Error ? err : new Error('Failed to run hashStreamWorker'));
        };

        worker.postMessage({
          taskId,
          file,
          ufdManifestText,
          chunkSizeBytes: options?.chunkSizeBytes,
        });
      });
    } catch {
      // Fall through to inline chunk verifier if module workers are blocked
    }
  }

  const chunkSize = options?.chunkSizeBytes ?? 8 * 1024 * 1024;
  const manifest = parseUfdManifest(ufdManifestText);
  const sha = new IncrementalSha256();
  const md5 = new IncrementalMd5();

  const totalBytes = file.size;
  let offset = 0;
  let chunkCount = 0;
  const startWall = performance.now();

  while (offset < totalBytes) {
    const end = Math.min(offset + chunkSize, totalBytes);
    const sliceBuf = await file.slice(offset, end).arrayBuffer();
    const u8 = new Uint8Array(sliceBuf);

    sha.update(u8);
    md5.update(u8);

    offset = end;
    chunkCount++;

    if (options?.onProgress) {
      const elapsedSec = Math.max(0.001, (performance.now() - startWall) / 1000);
      options.onProgress({
        bytesProcessed: offset,
        totalBytes,
        percent: totalBytes > 0 ? Math.round((offset / totalBytes) * 100) : 100,
        speedMBps: (offset / (1024 * 1024)) / elapsedSec
      });
    }

    // Yield to browser event loop between slices so large-file UI stays responsive
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  const calculatedSha256 = sha.digestHex();
  const calculatedMd5 = md5.digestHex();

  const sha256Match =
    Boolean(manifest.expectedSha256) && calculatedSha256 === manifest.expectedSha256;
  const md5Match =
    !manifest.expectedMd5 || calculatedMd5 === manifest.expectedMd5;
  const byteCountMatch =
    manifest.totalSizeBytes === 0 || totalBytes === manifest.totalSizeBytes;

  const bitDiffCount = manifest.expectedSha256
    ? countHexBitDifferences(calculatedSha256, manifest.expectedSha256)
    : 0;

  return {
    passed: sha256Match && md5Match && byteCountMatch,
    calculatedSha256,
    calculatedMd5,
    manifestSha256: manifest.expectedSha256,
    manifestMd5: manifest.expectedMd5,
    actualBytes: totalBytes,
    expectedBytes: manifest.totalSizeBytes,
    sha256Match,
    md5Match,
    byteCountMatch,
    bitDiffCount,
    verifiedAtIso: new Date().toISOString(),
    chunksVerified: Math.max(1, chunkCount)
  };
}

/**
 * Packages raw physical partition byte arrays (pulled live over WebUSB ADB) into a contiguous
 * forensic .bin stream + partition ledger with genuine FIPS 180-4 SHA-256 and RFC 1321 MD5 digests.
 */
export async function assemblePartitionChunksToEvidenceStream(
  rawParts: Array<{ partitionPath: string; label: string; rawBytes: Uint8Array }>
): Promise<{
  chunks: EvidencePartitionChunk[];
  assembledBuffer: Uint8Array;
  sha256: string;
  md5: string;
}> {
  const encoder = new TextEncoder();
  const framedParts: Array<{ partitionPath: string; label: string; block: Uint8Array }> = [];
  let totalBytes = 0;

  for (const part of rawParts) {
    const headerStr = `\n---FORENSICSTAGE_PARTITION:${part.partitionPath}|BYTES:${part.rawBytes.byteLength}---\n`;
    const headerBytes = encoder.encode(headerStr);
    const block = new Uint8Array(headerBytes.byteLength + part.rawBytes.byteLength);
    block.set(headerBytes, 0);
    block.set(part.rawBytes, headerBytes.byteLength);
    framedParts.push({ partitionPath: part.partitionPath, label: part.label, block });
    totalBytes += block.byteLength;
  }

  const assembledBuffer = new Uint8Array(totalBytes);
  const chunks: EvidencePartitionChunk[] = [];
  let offset = 0;

  for (let i = 0; i < framedParts.length; i++) {
    const fp = framedParts[i];
    const chunkSha256 = await computeSha256Hex(fp.block);
    assembledBuffer.set(fp.block, offset);
    chunks.push({
      index: i,
      partitionPath: fp.partitionPath,
      label: fp.label,
      offsetBytes: offset,
      byteLength: fp.block.byteLength,
      chunkSha256,
      data: fp.block
    });
    offset += fp.block.byteLength;
  }

  const sha256 = await computeSha256Hex(assembledBuffer);
  const md5 = computeMd5Hex(assembledBuffer);
  return { chunks, assembledBuffer, sha256, md5 };
}
