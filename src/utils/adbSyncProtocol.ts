/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * AOSP ADB Binary SYNC Wire Protocol Codec & Streaming Reader
 * Enables zero-install browser WebUSB binary push/pull/list (`sync:` service)
 * without requiring an external host adb daemon.
 */

export interface AdbSyncEntry {
  name: string;
  mode: number;
  size: number;
  mtime: number;
  isDirectory: boolean;
}

const S_IFMT = 0xf000;
const S_IFDIR = 0x4000;
export const ADB_SYNC_DATA_MAX = 64 * 1024; // 65536 bytes per AOSP sync spec

function writeAscii4(buf: Uint8Array, offset: number, tag: string): void {
  for (let i = 0; i < 4; i++) {
    buf[offset + i] = tag.charCodeAt(i) & 0xff;
  }
}

export function buildSyncCommand(
  tag: 'LIST' | 'STAT' | 'RECV' | 'SEND' | 'DATA' | 'DONE' | 'OKAY' | 'FAIL',
  arg: number
): Uint8Array {
  const out = new Uint8Array(8);
  writeAscii4(out, 0, tag);
  new DataView(out.buffer).setUint32(4, arg >>> 0, true);
  return out;
}

export function encodeSyncPathCommand(
  tag: 'LIST' | 'STAT' | 'RECV' | 'SEND',
  remotePath: string
): Uint8Array {
  const pathBytes = new TextEncoder().encode(remotePath);
  const out = new Uint8Array(8 + pathBytes.byteLength);
  writeAscii4(out, 0, tag);
  new DataView(out.buffer).setUint32(4, pathBytes.byteLength >>> 0, true);
  out.set(pathBytes, 8);
  return out;
}

export function encodeSyncSendPackets(
  remotePath: string,
  fileBytes: Uint8Array,
  mode = 0o100644,
  mtimeSeconds = Math.floor(Date.now() / 1000),
  chunkLimit = ADB_SYNC_DATA_MAX
): Uint8Array[] {
  const safeLimit = Math.max(1024, Math.min(ADB_SYNC_DATA_MAX, chunkLimit));
  const packets: Uint8Array[] = [];
  packets.push(encodeSyncPathCommand('SEND', `${remotePath},${mode}`));

  for (let offset = 0; offset < fileBytes.byteLength; offset += safeLimit) {
    const end = Math.min(offset + safeLimit, fileBytes.byteLength);
    const sliceLen = end - offset;
    const pkt = new Uint8Array(8 + sliceLen);
    writeAscii4(pkt, 0, 'DATA');
    new DataView(pkt.buffer).setUint32(4, sliceLen >>> 0, true);
    pkt.set(fileBytes.subarray(offset, end), 8);
    packets.push(pkt);
  }

  packets.push(buildSyncCommand('DONE', mtimeSeconds));
  return packets;
}

export class SyncStreamReader {
  private buffer = new Uint8Array(0);
  private eof = false;
  private readonly decoder = new TextDecoder();

  constructor(private readonly readMore: () => Promise<Uint8Array | null>) {}

  private append(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    const merged = new Uint8Array(this.buffer.byteLength + chunk.byteLength);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.byteLength);
    this.buffer = merged;
  }

  private async ensure(bytesNeeded: number): Promise<boolean> {
    while (this.buffer.byteLength < bytesNeeded) {
      if (this.eof) return false;
      const next = await this.readMore();
      if (next === null) {
        this.eof = true;
        return this.buffer.byteLength >= bytesNeeded;
      }
      this.append(next);
    }
    return true;
  }

  private async readBytes(length: number, label: string): Promise<Uint8Array> {
    if (length === 0) return new Uint8Array(0);
    const ok = await this.ensure(length);
    if (!ok) {
      throw new Error(`Unexpected EOF while reading ADB sync ${label} (${length} bytes).`);
    }
    const slice = this.buffer.slice(0, length);
    this.buffer = this.buffer.slice(length);
    return slice;
  }

  private async readTag(): Promise<string | null> {
    const ok = await this.ensure(4);
    if (!ok) return null;
    const tagBytes = this.buffer.slice(0, 4);
    this.buffer = this.buffer.slice(4);
    return String.fromCharCode(tagBytes[0], tagBytes[1], tagBytes[2], tagBytes[3]);
  }

  private async readUint32Le(label: string): Promise<number> {
    const raw = await this.readBytes(4, label);
    return new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(0, true);
  }

  private async throwFailPacket(): Promise<never> {
    const msgLen = await this.readUint32Le('FAIL length');
    const safeLen = Math.min(msgLen, 65536);
    const msgBytes = await this.readBytes(safeLen, 'FAIL message');
    const msg = this.decoder.decode(msgBytes).trim() || 'Remote ADB sync failed.';
    throw new Error(msg);
  }

  async readListEntries(): Promise<AdbSyncEntry[]> {
    const entries: AdbSyncEntry[] = [];
    while (true) {
      const tag = await this.readTag();
      if (!tag) break;
      if (tag === 'DENT') {
        const header = await this.readBytes(16, 'DENT metadata');
        const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
        const mode = view.getUint32(0, true);
        const size = view.getUint32(4, true);
        const mtime = view.getUint32(8, true);
        const nameLen = view.getUint32(12, true);
        const nameBytes = await this.readBytes(Math.min(nameLen, 4096), 'DENT filename');
        const name = this.decoder.decode(nameBytes);
        if (name !== '.' && name !== '..') {
          entries.push({
            name,
            mode,
            size,
            mtime,
            isDirectory: (mode & S_IFMT) === S_IFDIR,
          });
        }
      } else if (tag === 'DONE') {
        // DONE record in DENT stream has 4 zero uint32 fields (16 trailing bytes)
        await this.ensure(16);
        if (this.buffer.byteLength >= 16) {
          this.buffer = this.buffer.slice(16);
        }
        break;
      } else if (tag === 'FAIL') {
        await this.throwFailPacket();
      } else {
        throw new Error(`Unexpected ADB sync LIST response tag "${tag}".`);
      }
    }
    return entries;
  }

  async readRecvBytes(onProgress?: (bytesReceived: number) => void): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const tag = await this.readTag();
      if (!tag) {
        throw new Error('ADB sync RECV stream ended before DONE marker.');
      }
      if (tag === 'DATA') {
        const len = await this.readUint32Le('DATA length');
        const payload = await this.readBytes(len, 'DATA payload');
        chunks.push(payload);
        totalBytes += payload.byteLength;
        onProgress?.(totalBytes);
      } else if (tag === 'DONE') {
        await this.readBytes(4, 'DONE trailer');
        break;
      } else if (tag === 'FAIL') {
        await this.throwFailPacket();
      } else {
        throw new Error(`Unexpected ADB sync RECV response tag "${tag}".`);
      }
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  }

  async readSendStatus(): Promise<void> {
    const tag = await this.readTag();
    if (!tag) {
      throw new Error('ADB sync SEND stream closed without confirmation.');
    }
    if (tag === 'OKAY') {
      await this.readBytes(4, 'OKAY trailer');
      return;
    }
    if (tag === 'FAIL') {
      await this.throwFailPacket();
    }
    throw new Error(`Unexpected ADB sync SEND status tag "${tag}".`);
  }
}
