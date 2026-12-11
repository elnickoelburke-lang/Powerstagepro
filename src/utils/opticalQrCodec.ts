/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface OpticalPacket {
  raw: string;
  msgId: string;
  index: number; // 1-based
  total: number;
  crc32: string;
  chunk: string;
}

export interface OpticalAssemblyState {
  msgId: string;
  total: number;
  receivedIndices: number[];
  expectedCrc32: string;
  completed: boolean;
  crcValid: boolean | null;
  payload: string | null;
  error?: string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

export function encodeUtf8Base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeUtf8Base64Url(b64Url: string): string {
  const padded = b64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64Url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes an arbitrary text/JSON/script payload into numbered PSOPT1 frames
 * suitable for looping animated QR codes across a screen-to-camera bridge.
 */
export function encodeOpticalPackets(
  payload: string,
  chunkSize = 140,
  explicitMsgId?: string
): OpticalPacket[] {
  const cleanPayload = payload ?? '';
  const crc = crc32Hex(cleanPayload);
  const b64 = encodeUtf8Base64Url(cleanPayload);
  const msgId =
    explicitMsgId ||
    Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()
      .padEnd(4, 'X');

  const safeChunk = Math.max(40, Math.min(360, chunkSize));
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += safeChunk) {
    chunks.push(b64.slice(i, i + safeChunk));
  }
  if (chunks.length === 0) chunks.push('');

  const total = chunks.length;
  return chunks.map((chunk, idx) => {
    const index = idx + 1;
    const raw = `PSOPT1|${msgId}|${index}/${total}|${crc}|${chunk}`;
    return {
      raw,
      msgId,
      index,
      total,
      crc32: crc,
      chunk,
    };
  });
}

export function parseOpticalPacket(rawText: string): OpticalPacket | null {
  const text = String(rawText || '').trim();
  if (!text.startsWith('PSOPT1|')) return null;
  const parts = text.split('|');
  if (parts.length < 5) return null;
  const msgId = parts[1].trim();
  const seqParts = parts[2].split('/');
  if (seqParts.length !== 2) return null;
  const index = Number(seqParts[0]);
  const total = Number(seqParts[1]);
  const crc32 = parts[3].trim().toUpperCase();
  const chunk = parts.slice(4).join('|');
  if (!msgId || !Number.isInteger(index) || !Number.isInteger(total) || index < 1 || total < 1 || index > total) {
    return null;
  }
  return { raw: text, msgId, index, total, crc32, chunk };
}

export class OpticalSessionAssembler {
  private msgId = '';
  private total = 0;
  private expectedCrc = '';
  private chunks = new Map<number, string>();

  reset(): void {
    this.msgId = '';
    this.total = 0;
    this.expectedCrc = '';
    this.chunks.clear();
  }

  ingest(rawText: string): { accepted: boolean; isPacket: boolean; state: OpticalAssemblyState | null } {
    const pkt = parseOpticalPacket(rawText);
    if (!pkt) {
      return { accepted: false, isPacket: false, state: this.getState() };
    }

    // Start new session if msgId changes
    if (this.msgId !== pkt.msgId) {
      this.msgId = pkt.msgId;
      this.total = pkt.total;
      this.expectedCrc = pkt.crc32;
      this.chunks.clear();
    }

    const alreadyHad = this.chunks.has(pkt.index);
    this.chunks.set(pkt.index, pkt.chunk);

    return {
      accepted: !alreadyHad,
      isPacket: true,
      state: this.getState(),
    };
  }

  getState(): OpticalAssemblyState | null {
    if (!this.msgId || this.total <= 0) return null;
    const receivedIndices = Array.from(this.chunks.keys()).sort((a, b) => a - b);
    const completed = receivedIndices.length === this.total;

    if (!completed) {
      return {
        msgId: this.msgId,
        total: this.total,
        receivedIndices,
        expectedCrc32: this.expectedCrc,
        completed: false,
        crcValid: null,
        payload: null,
      };
    }

    try {
      let fullB64 = '';
      for (let i = 1; i <= this.total; i++) {
        fullB64 += this.chunks.get(i) || '';
      }
      const decoded = decodeUtf8Base64Url(fullB64);
      const actualCrc = crc32Hex(decoded);
      const crcValid = actualCrc === this.expectedCrc;
      return {
        msgId: this.msgId,
        total: this.total,
        receivedIndices,
        expectedCrc32: this.expectedCrc,
        completed: true,
        crcValid,
        payload: decoded,
        error: crcValid ? undefined : `CRC mismatch (expected ${this.expectedCrc}, got ${actualCrc})`,
      };
    } catch (err: any) {
      return {
        msgId: this.msgId,
        total: this.total,
        receivedIndices,
        expectedCrc32: this.expectedCrc,
        completed: true,
        crcValid: false,
        payload: null,
        error: err?.message || 'Failed to decode optical payload.',
      };
    }
  }
}
