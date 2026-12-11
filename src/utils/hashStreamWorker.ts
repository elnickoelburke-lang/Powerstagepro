/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dedicated WebWorker for constant-RAM streaming FIPS 180-4 SHA-256 and RFC 1321 MD5
 * cryptographic verification of multi-gigabyte (64GB–256GB+) forensic binary images.
 */

import {
  IncrementalMd5,
  IncrementalSha256,
  countHexBitDifferences,
  parseUfdManifest,
  type StreamVerificationResult,
} from './ufdStreamVerifier';

export interface HashWorkerRequest {
  taskId: string;
  file: File;
  ufdManifestText: string;
  chunkSizeBytes?: number;
}

export type HashWorkerMessage =
  | {
      type: 'PROGRESS';
      taskId: string;
      bytesProcessed: number;
      totalBytes: number;
      percent: number;
      speedMBps: number;
    }
  | {
      type: 'RESULT';
      taskId: string;
      result: StreamVerificationResult;
    }
  | {
      type: 'ERROR';
      taskId: string;
      message: string;
    };

self.onmessage = async (event: MessageEvent<HashWorkerRequest>) => {
  const { taskId, file, ufdManifestText, chunkSizeBytes } = event.data;

  try {
    const chunkSize = chunkSizeBytes ?? 8 * 1024 * 1024;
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

      const elapsedSec = Math.max(0.001, (performance.now() - startWall) / 1000);
      self.postMessage({
        type: 'PROGRESS',
        taskId,
        bytesProcessed: offset,
        totalBytes,
        percent: totalBytes > 0 ? Math.round((offset / totalBytes) * 100) : 100,
        speedMBps: (offset / (1024 * 1024)) / elapsedSec,
      } satisfies HashWorkerMessage);
    }

    const calculatedSha256 = sha.digestHex();
    const calculatedMd5 = md5.digestHex();

    const sha256Match = Boolean(manifest.expectedSha256) && calculatedSha256 === manifest.expectedSha256;
    const md5Match = !manifest.expectedMd5 || calculatedMd5 === manifest.expectedMd5;
    const byteCountMatch = manifest.totalSizeBytes === 0 || totalBytes === manifest.totalSizeBytes;
    const bitDiffCount = manifest.expectedSha256
      ? countHexBitDifferences(calculatedSha256, manifest.expectedSha256)
      : 0;

    const result: StreamVerificationResult = {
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
      chunksVerified: Math.max(1, chunkCount),
    };

    self.postMessage({
      type: 'RESULT',
      taskId,
      result,
    } satisfies HashWorkerMessage);
  } catch (err: any) {
    self.postMessage({
      type: 'ERROR',
      taskId,
      message: err?.message || 'Worker streaming verification failed',
    } satisfies HashWorkerMessage);
  }
};
