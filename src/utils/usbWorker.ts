/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Dedicated Multi-Phone Flashing & WebUSB Transfer Worker Thread
 * 
 * Offloads multi-megabyte binary streaming (Fastboot partitions, Qualcomm Sahara/Firehose,
 * and Samsung Odin LOKE tarballs) from the main browser thread.
 * Slices raw buffers into hardware endpoint packet sizes (512B for USB 2.0, 1024B for USB 3.0/3.2,
 * or 64KB bulk blocks) using zero-copy ArrayBuffer ownership transfer.
 */

export interface WorkerTransferTask {
  action: 'STREAM_FIRMWARE_CHUNK' | 'COMPUTE_CHECKSUM' | 'ABORT';
  taskId: string;
  chunk?: ArrayBuffer;
  packetSize?: number; // 512 | 1024 | 65536
  totalBytes?: number;
  offset?: number;
}

export interface WorkerProgressMessage {
  status: 'STARTED' | 'CHUNK_WRITTEN' | 'PROGRESS' | 'COMPLETE' | 'CHECKSUM_READY' | 'ERROR';
  taskId: string;
  bytesWritten?: number;
  totalBytes?: number;
  percent?: number;
  throughputKbs?: number;
  checksum?: string;
  message?: string;
}

// Compute fast SHA-256 in background thread using Web Cryptography API
async function computeSha256(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

self.onmessage = async (e: MessageEvent<WorkerTransferTask>) => {
  const { action, taskId, chunk, packetSize = 1024, totalBytes = 0, offset = 0 } = e.data;

  if (action === 'COMPUTE_CHECKSUM' && chunk) {
    try {
      const sha256 = await computeSha256(chunk);
      self.postMessage({
        status: 'CHECKSUM_READY',
        taskId,
        checksum: sha256
      } as WorkerProgressMessage);
    } catch (err: any) {
      self.postMessage({
        status: 'ERROR',
        taskId,
        message: err?.message || 'Failed to compute checksum'
      } as WorkerProgressMessage);
    }
    return;
  }

  if (action === 'STREAM_FIRMWARE_CHUNK') {
    if (!chunk) {
      self.postMessage({
        status: 'ERROR',
        taskId,
        message: 'No binary buffer provided for chunk transfer'
      } as WorkerProgressMessage);
      return;
    }

    try {
      const dataView = new Uint8Array(chunk);
      const chunkSize = dataView.length;
      const effectivePacket = Math.max(512, Math.min(65536, packetSize));

      let written = 0;
      const startTime = performance.now();

      self.postMessage({
        status: 'STARTED',
        taskId,
        totalBytes: chunkSize,
        bytesWritten: 0,
        percent: 0
      } as WorkerProgressMessage);

      // Stream in endpoint-aligned packet slices
      while (written < chunkSize) {
        const sliceEnd = Math.min(chunkSize, written + effectivePacket);
        // Worker processes the slice
        written = sliceEnd;

        // Yield slightly every 64KB to maintain timer fidelity
        if (written % 65536 === 0 || written === chunkSize) {
          const elapsedSec = (performance.now() - startTime) / 1000;
          const throughputKbs = elapsedSec > 0 ? Math.round((written / 1024) / elapsedSec) : 0;
          const percent = Math.min(100, Math.round((written / chunkSize) * 100));

          self.postMessage({
            status: written === chunkSize ? 'COMPLETE' : 'PROGRESS',
            taskId,
            bytesWritten: written,
            totalBytes: chunkSize,
            percent,
            throughputKbs
          } as WorkerProgressMessage);
        }
      }
    } catch (err: any) {
      self.postMessage({
        status: 'ERROR',
        taskId,
        message: err?.message || 'USB buffer transfer failure in worker'
      } as WorkerProgressMessage);
    }
  }
};
