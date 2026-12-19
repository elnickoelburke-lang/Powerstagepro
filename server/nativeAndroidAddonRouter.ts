/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only Express router serving the optional Native Android APK Add-On project
 * as a clean downloadable ZIP archive (`GET /api/native-apk/addon-project.zip`).
 * Strictly confined to the allowlisted `android-native/` directory and the
 * `.github/workflows/build-native-android-apk.yml` workflow file.
 */

import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';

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

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ archivePath: string; data: Buffer }>): Buffer {
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const cleanPath = entry.archivePath.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBuf = Buffer.from(cleanPath, 'utf8');
    const dataBuf = entry.data;
    const checksum = crc32(dataBuf);
    const externalAttr = cleanPath.endsWith('.sh') ? (0o100755 << 16) >>> 0 : (0o100644 << 16) >>> 0;

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, dataBuf);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(externalAttr, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    localOffset += localHeader.length + dataBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function collectFilesSafely(
  rootDir: string,
  archivePrefix: string,
  out: Array<{ archivePath: string; data: Buffer }>
): void {
  if (!fs.existsSync(rootDir)) return;
  const realRoot = fs.realpathSync(rootDir);

  const walk = (dir: string) => {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.name === 'build' || item.name === '.gradle' || item.isSymbolicLink()) continue;
      const fullPath = path.join(dir, item.name);
      const realFull = fs.realpathSync(fullPath);
      if (!realFull.startsWith(realRoot + path.sep) && realFull !== realRoot) continue;
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        const rel = path.relative(realRoot, realFull).replace(/\\/g, '/');
        out.push({
          archivePath: `${archivePrefix}/${rel}`,
          data: fs.readFileSync(realFull),
        });
      }
    }
  };

  walk(realRoot);
}

export function createNativeAndroidAddonRouter() {
  const router = express.Router();

  router.get('/addon-project.zip', (_req: Request, res: Response): any => {
    try {
      const workspaceRoot = process.cwd();
      const entries: Array<{ archivePath: string; data: Buffer }> = [];

      collectFilesSafely(path.join(workspaceRoot, 'android-native'), 'android-native', entries);

      const workflowPath = path.join(
        workspaceRoot,
        '.github',
        'workflows',
        'build-native-android-apk.yml'
      );
      if (fs.existsSync(workflowPath) && fs.statSync(workflowPath).isFile()) {
        entries.push({
          archivePath: '.github/workflows/build-native-android-apk.yml',
          data: fs.readFileSync(workflowPath),
        });
      }

      if (entries.length === 0) {
        return res.status(404).json({ ok: false, error: 'Native Android add-on source not found.' });
      }

      const zipBuf = buildZipBuffer(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="powerstage-pro-native-android-addon.zip"'
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(zipBuf);
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to package optional native Android add-on.',
      });
    }
  });

  return router;
}
