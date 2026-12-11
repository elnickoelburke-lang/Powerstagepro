/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Client-Side Android Backup (.ab) Parser
 * Reads the ANDROID BACKUP header, decompresses unencrypted zlib payloads
 * via standard Web Streams DecompressionStream('deflate'), and unpacks the
 * inner POSIX USTAR TAR archive completely in browser RAM.
 */

import { computeSha256Hex } from './ufdStreamVerifier';

export interface ExtractedAbFileEntry {
  path: string;
  size: number;
  sha256: string;
  isSqlite: boolean;
  bytes: Uint8Array;
}

export interface ParsedAndroidBackupResult {
  formatVersion: number;
  compressed: boolean;
  encryption: string;
  files: ExtractedAbFileEntry[];
}

function readAsciiString(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = start; i < start + len; i++) {
    if (bytes[i] === 0) break;
    out += String.fromCharCode(bytes[i]);
  }
  return out.trim();
}

function parsePosixTar(tarBytes: Uint8Array): Array<{ path: string; bytes: Uint8Array }> {
  const entries: Array<{ path: string; bytes: Uint8Array }> = [];
  let offset = 0;

  while (offset + 512 <= tarBytes.byteLength) {
    const header = tarBytes.subarray(offset, offset + 512);
    // Check 512-byte zero block EOF marker
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const name = readAsciiString(header, 0, 100);
    const sizeOctal = readAsciiString(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 48);
    const prefix = readAsciiString(header, 345, 155);
    const fullPath = prefix ? `${prefix}/${name}` : name;
    const fileSize = parseInt(sizeOctal, 8) || 0;

    offset += 512;
    if ((typeFlag === '0' || typeFlag === '\0') && fileSize > 0 && offset + fileSize <= tarBytes.byteLength) {
      entries.push({
        path: fullPath,
        bytes: tarBytes.slice(offset, offset + fileSize),
      });
    }

    const paddedBlocks = Math.ceil(fileSize / 512) * 512;
    offset += paddedBlocks;
  }

  return entries;
}

async function inflateZlibStream(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser DecompressionStream API unavailable for .ab zlib decompression.');
  }
  const cleanBuf = new ArrayBuffer(compressed.byteLength);
  new Uint8Array(cleanBuf).set(compressed);
  const stream = new Blob([cleanBuf]).stream().pipeThrough(new DecompressionStream('deflate'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export async function parseAndroidBackupArchive(fileBytes: Uint8Array): Promise<ParsedAndroidBackupResult> {
  // Header consists of 4 newline-terminated ASCII lines:
  // ANDROID BACKUP\n<version>\n<compressed 0|1>\n<encryption none|AES-256>\n
  let lineCount = 0;
  let headerEndOffset = 0;
  for (let i = 0; i < Math.min(512, fileBytes.byteLength); i++) {
    if (fileBytes[i] === 0x0a) {
      lineCount++;
      if (lineCount === 4) {
        headerEndOffset = i + 1;
        break;
      }
    }
  }

  if (headerEndOffset === 0) {
    throw new Error('Invalid Android Backup (.ab) header: expected 4 newline-delimited header lines.');
  }

  const headerLines = new TextDecoder()
    .decode(fileBytes.subarray(0, headerEndOffset))
    .trim()
    .split(/\r?\n/);

  if (headerLines[0] !== 'ANDROID BACKUP') {
    throw new Error(`Not an Android Backup archive (found "${headerLines[0]}").`);
  }

  const formatVersion = parseInt(headerLines[1], 10) || 1;
  const compressed = headerLines[2] === '1';
  const encryption = headerLines[3] || 'none';

  if (encryption.toLowerCase() !== 'none') {
    throw new Error(
      `This .ab archive is encrypted ("${encryption}"). Provide an unencrypted ADB backup (encryption=none) for client-side WASM extraction.`
    );
  }

  const payload = fileBytes.subarray(headerEndOffset);
  const tarBytes = compressed ? await inflateZlibStream(payload) : payload;
  const rawEntries = parsePosixTar(tarBytes);

  const sqliteMagic = 'SQLite format 3\0';
  const dec = new TextDecoder();
  const files: ExtractedAbFileEntry[] = [];

  for (const entry of rawEntries) {
    const isSqlite =
      entry.bytes.byteLength >= 16 && dec.decode(entry.bytes.subarray(0, 16)) === sqliteMagic;
    const sha256 = await computeSha256Hex(entry.bytes);
    files.push({
      path: entry.path,
      size: entry.bytes.byteLength,
      sha256,
      isSqlite,
      bytes: entry.bytes,
    });
  }

  return {
    formatVersion,
    compressed,
    encryption,
    files,
  };
}
