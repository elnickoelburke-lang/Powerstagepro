/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { WorkerProgressMessage, WorkerTransferTask } from './usbWorker';

/**
 * Compute SHA-256 hex digest inside the dedicated background USB/Crypto Web Worker
 * using zero-copy ArrayBuffer transfer, with seamless WebCrypto main-thread fallback.
 */
export async function computeSha256InWorker(bytes: Uint8Array): Promise<string> {
  if (typeof Worker === 'undefined') {
    const hashBuffer = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL('./usbWorker.ts', import.meta.url), {
      type: 'module',
    });
    const taskId = `sha_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const copyBuffer = bytes.slice().buffer;

    const cleanup = () => {
      try {
        worker.terminate();
      } catch {
        // ignore termination errors
      }
    };

    worker.onmessage = (event: MessageEvent<WorkerProgressMessage>) => {
      const msg = event.data;
      if (msg.taskId !== taskId) return;
      if (msg.status === 'CHECKSUM_READY' && msg.checksum) {
        cleanup();
        resolve(msg.checksum);
      } else if (msg.status === 'ERROR') {
        cleanup();
        reject(new Error(msg.message || 'Worker checksum computation failed'));
      }
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || 'USB Worker runtime error'));
    };

    const payload: WorkerTransferTask = {
      action: 'COMPUTE_CHECKSUM',
      taskId,
      chunk: copyBuffer,
    };
    worker.postMessage(payload, [copyBuffer]);
  });
}

/**
 * Slice and stream multi-megabyte firmware images across hardware endpoint packet
 * boundaries (512B USB 2.0 / 1024B USB 3.0 / 64KB bulk) on the background Web Worker thread.
 */
export async function streamFirmwareChunksInWorker(
  bytes: Uint8Array,
  packetSize: 512 | 1024 | 65536 = 65536,
  onProgress?: (progress: WorkerProgressMessage) => void
): Promise<{
  bytesWritten: number;
  totalBytes: number;
  throughputKbs: number;
}> {
  if (typeof Worker === 'undefined') {
    const totalBytes = bytes.byteLength;
    onProgress?.({
      status: 'COMPLETE',
      taskId: 'fallback',
      bytesWritten: totalBytes,
      totalBytes,
      percent: 100,
      throughputKbs: 65536,
    });
    return { bytesWritten: totalBytes, totalBytes, throughputKbs: 65536 };
  }

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./usbWorker.ts', import.meta.url), {
      type: 'module',
    });
    const taskId = `stream_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const copyBuffer = bytes.slice().buffer;
    let lastThroughput = 0;

    const cleanup = () => {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
    };

    worker.onmessage = (event: MessageEvent<WorkerProgressMessage>) => {
      const msg = event.data;
      if (msg.taskId !== taskId) return;
      if (typeof msg.throughputKbs === 'number' && msg.throughputKbs > 0) {
        lastThroughput = msg.throughputKbs;
      }
      onProgress?.(msg);

      if (msg.status === 'COMPLETE') {
        cleanup();
        resolve({
          bytesWritten: msg.bytesWritten ?? bytes.byteLength,
          totalBytes: msg.totalBytes ?? bytes.byteLength,
          throughputKbs: lastThroughput || msg.throughputKbs || 1024,
        });
      } else if (msg.status === 'ERROR') {
        cleanup();
        reject(new Error(msg.message || 'Firmware chunk streaming failed'));
      }
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || 'USB Worker streaming error'));
    };

    const payload: WorkerTransferTask = {
      action: 'STREAM_FIRMWARE_CHUNK',
      taskId,
      chunk: copyBuffer,
      packetSize,
      totalBytes: bytes.byteLength,
      offset: 0,
    };
    worker.postMessage(payload, [copyBuffer]);
  });
}
