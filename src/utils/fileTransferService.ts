/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Unified Multi-Transport File Transfer Engine
 *
 * Routes binary file transfers seamlessly across:
 *   1. Direct Browser WebUSB ADB (`sync:` SEND / RECV / LIST — zero PC helper needed)
 *   2. Host Bridge / Termux / Switchboard WSS Tunnel (`adb_push`, `adb_pull`, `fs_read`, `fs_write`)
 *   3. Local Wi-Fi HTTP File Server (`/files/...` for camera QR / browser downloads)
 */

import { computeSha256Hex } from './ufdStreamVerifier';
import { sharedWebUsbAdb } from './webUsbAdbTransport';
import { sharedHostWsClient } from './hostWebSocketClient';
import { unifiedConsoleBridge } from './unifiedConsoleBridge';
import { unifiedSystemStream } from './unifiedSystemStream';
import type { AdbSyncEntry } from './adbSyncProtocol';

export type FileTransferPlane = 'auto' | 'webusb_sync' | 'host_bridge_adb';

export interface UnifiedPhoneFileItem {
  name: string;
  fullPath: string;
  isDirectory: boolean;
  sizeBytes: number | null;
  sizeText: string;
  permissions: string;
  mtimeSec?: number;
}

export interface UnifiedHostFileItem {
  name: string;
  relPath: string;
  isDirectory: boolean;
  sizeBytes: number;
  sizeText: string;
  modifiedIso: string;
}

export type TransferDirection =
  | 'browser_to_phone'
  | 'phone_to_browser'
  | 'browser_to_host'
  | 'host_to_browser'
  | 'host_to_phone'
  | 'phone_to_host';

export interface FileTransferJobRecord {
  id: string;
  fileName: string;
  direction: TransferDirection;
  sourceLabel: string;
  targetLabel: string;
  transportUsed: 'WebUSB ADB SYNC' | 'Host Bridge ADB' | 'Switchboard Relay';
  totalBytes: number;
  transferredBytes: number;
  percent: number;
  status: 'queued' | 'transferring' | 'completed' | 'failed';
  sha256?: string;
  error?: string;
  startedAtIso: string;
  completedAtIso?: string;
  durationMs?: number;
}

export interface FileTransferSnapshot {
  jobs: FileTransferJobRecord[];
  activePlane: 'webusb_sync' | 'host_bridge_adb' | 'none';
  activePlaneLabel: string;
  activeJobCount: number;
}

export function sanitizeTransferFileName(rawName: string): string {
  const leaf = String(rawName || '')
    .replace(/\0/g, '')
    .split(/[/\\]/)
    .filter(Boolean)
    .pop();
  if (!leaf || leaf === '.' || leaf === '..') {
    return `file_${Date.now()}.bin`;
  }
  return leaf.replace(/[\r\n]/g, '_');
}

export function joinPosixPath(dirPath: string, name: string): string {
  const cleanDir = (dirPath || '/sdcard').replace(/\/+$/, '') || '/';
  const cleanName = sanitizeTransferFileName(name);
  return cleanDir === '/' ? `/${cleanName}` : `${cleanDir}/${cleanName}`;
}

export function parentPosixPath(currentPath: string): string {
  const trimmed = (currentPath || '/sdcard').replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return '/';
  const parts = trimmed.split('/').filter(Boolean);
  parts.pop();
  return parts.length === 0 ? '/' : `/${parts.join('/')}`;
}

export function isProtectedRemotePath(remotePath: string): boolean {
  const norm = (remotePath || '').trim().replace(/\/+$/, '') || '/';
  return (
    norm === '/' ||
    norm === '/sdcard' ||
    norm === '/storage' ||
    norm === '/system' ||
    norm === '/vendor' ||
    norm === '/data' ||
    norm === '/data/local' ||
    norm === '/data/local/tmp'
  );
}

export function formatByteSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000; // 32 KB stack-safe chunks
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    parts.push(String.fromCharCode.apply(null, slice as unknown as number[]));
  }
  return btoa(parts.join(''));
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function escapeSingleQuotesShell(input: string): string {
  return String(input || '').replace(/'/g, `'\\''`);
}

export function parseAdbShellLsFallback(stdout: string, parentDir: string): UnifiedPhoneFileItem[] {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const items: UnifiedPhoneFileItem[] = [];

  for (const line of lines) {
    if (/^total\s+\d+/i.test(line)) continue;
    const match = line.match(
      /^([dl\-cbps][rwxstST\-]{9}[+@.]?)\s+\d+\s+\S+\s+\S+\s+(\d+)?\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+(.+)$/
    );
    if (match) {
      const perms = match[1];
      const sizeNum = match[2] ? Number(match[2]) : null;
      let rawName = match[3].trim();
      const arrowIdx = rawName.indexOf(' -> ');
      if (arrowIdx !== -1 && perms.startsWith('l')) {
        rawName = rawName.slice(0, arrowIdx).trim();
      }
      if (!rawName || rawName === '.' || rawName === '..') continue;
      const isDir = perms.startsWith('d') || perms.startsWith('l');
      items.push({
        name: rawName,
        fullPath: joinPosixPath(parentDir, rawName),
        isDirectory: isDir,
        sizeBytes: isDir ? null : sizeNum,
        sizeText: isDir ? 'DIR' : formatByteSize(sizeNum),
        permissions: perms,
      });
    }
  }
  return sortPhoneItems(items);
}

function sortPhoneItems(items: UnifiedPhoneFileItem[]): UnifiedPhoneFileItem[] {
  return [...items].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function formatSyncMode(mode: number, isDir: boolean): string {
  const prefix = isDir ? 'd' : '-';
  const perms = (mode & 0o777).toString(8).padStart(3, '0');
  return `${prefix}${perms}`;
}

export function syncEntryToPhoneItem(entry: AdbSyncEntry, parentDir: string): UnifiedPhoneFileItem {
  return {
    name: entry.name,
    fullPath: joinPosixPath(parentDir, entry.name),
    isDirectory: entry.isDirectory,
    sizeBytes: entry.isDirectory ? null : entry.size,
    sizeText: entry.isDirectory ? 'DIR' : formatByteSize(entry.size),
    permissions: formatSyncMode(entry.mode, entry.isDirectory),
    mtimeSec: entry.mtime,
  };
}

export function buildHostLanShareUrl(hostHttpUrl: string, relPath: string): string {
  const cleanBase = (hostHttpUrl || 'http://127.0.0.1:8765').replace(/\/+$/, '');
  const encodedRel = relPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${cleanBase}/files/${encodedRel}`;
}

export function triggerBrowserDownload(bytes: Uint8Array, fileName: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const cleanBuf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(cleanBuf).set(bytes);
  const blob = new Blob([cleanBuf], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = sanitizeTransferFileName(fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

type SnapshotListener = (snapshot: FileTransferSnapshot) => void;

export class FileTransferEngine {
  private jobs: FileTransferJobRecord[] = [];
  private listeners = new Set<SnapshotListener>();

  resolveActivePlane(preferred: FileTransferPlane = 'auto'): {
    plane: 'webusb_sync' | 'host_bridge_adb' | 'none';
    label: string;
    transportTag: FileTransferJobRecord['transportUsed'];
  } {
    const usbLive = sharedWebUsbAdb.isConnected();
    const hostLive = sharedHostWsClient.isReady();
    const isRelay =
      hostLive && sharedHostWsClient.getSnapshot().transportMode === 'wss_switchboard_relay';

    if (preferred === 'webusb_sync') {
      return usbLive
        ? { plane: 'webusb_sync', label: 'WebUSB ADB Binary SYNC', transportTag: 'WebUSB ADB SYNC' }
        : { plane: 'none', label: 'WebUSB ADB not connected', transportTag: 'WebUSB ADB SYNC' };
    }
    if (preferred === 'host_bridge_adb') {
      return hostLive
        ? {
            plane: 'host_bridge_adb',
            label: isRelay ? 'Switchboard WSS Relay Bridge' : 'Host Bridge ADB (127.0.0.1:8765)',
            transportTag: isRelay ? 'Switchboard Relay' : 'Host Bridge ADB',
          }
        : { plane: 'none', label: 'Host Bridge not connected', transportTag: 'Host Bridge ADB' };
    }

    if (usbLive) {
      return { plane: 'webusb_sync', label: 'WebUSB ADB Binary SYNC', transportTag: 'WebUSB ADB SYNC' };
    }
    if (hostLive) {
      return {
        plane: 'host_bridge_adb',
        label: isRelay ? 'Switchboard WSS Relay Bridge' : 'Host Bridge ADB',
        transportTag: isRelay ? 'Switchboard Relay' : 'Host Bridge ADB',
      };
    }

    return {
      plane: 'none',
      label: 'No active file channel',
      transportTag: 'WebUSB ADB SYNC',
    };
  }

  getSnapshot(preferred: FileTransferPlane = 'auto'): FileTransferSnapshot {
    const resolved = this.resolveActivePlane(preferred);
    return {
      jobs: [...this.jobs],
      activePlane: resolved.plane,
      activePlaneLabel: resolved.label,
      activeJobCount: this.jobs.filter((j) => j.status === 'transferring' || j.status === 'queued')
        .length,
    };
  }

  subscribe(listener: SnapshotListener, preferred: FileTransferPlane = 'auto'): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot(preferred));
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // ignore listener errors
      }
    }
  }

  private createJob(
    partial: Omit<
      FileTransferJobRecord,
      'id' | 'startedAtIso' | 'transferredBytes' | 'percent' | 'status'
    >
  ): FileTransferJobRecord {
    const job: FileTransferJobRecord = {
      ...partial,
      id: `ft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      transferredBytes: 0,
      percent: 0,
      status: 'transferring',
      startedAtIso: new Date().toISOString(),
    };
    this.jobs = [job, ...this.jobs].slice(0, 40);
    this.emit();
    return job;
  }

  private updateJob(id: string, patch: Partial<FileTransferJobRecord>): void {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
    this.emit();
  }

  clearHistory(): void {
    this.jobs = this.jobs.filter((j) => j.status === 'transferring');
    this.emit();
  }

  async listPhoneDirectory(
    remotePath = '/sdcard',
    serial?: string,
    preferred: FileTransferPlane = 'auto'
  ): Promise<{
    ok: boolean;
    remotePath: string;
    entries: UnifiedPhoneFileItem[];
    planeUsed: string;
    error?: string;
  }> {
    const cleanPath = (remotePath || '/sdcard').trim() || '/sdcard';
    const active = this.resolveActivePlane(preferred);

    if (active.plane === 'webusb_sync') {
      try {
        const syncEntries = await sharedWebUsbAdb.syncList(cleanPath);
        const mapped = sortPhoneItems(syncEntries.map((e) => syncEntryToPhoneItem(e, cleanPath)));
        return { ok: true, remotePath: cleanPath, entries: mapped, planeUsed: active.label };
      } catch {
        // Graceful fallback to shell `ls -la` over WebUSB if device adbd blocks sync LIST
        try {
          const out = await sharedWebUsbAdb.shell(
            `ls -la '${escapeSingleQuotesShell(cleanPath)}'`
          );
          const mapped = parseAdbShellLsFallback(out, cleanPath);
          return { ok: true, remotePath: cleanPath, entries: mapped, planeUsed: `${active.label} (shell ls)` };
        } catch (shellErr: any) {
          return {
            ok: false,
            remotePath: cleanPath,
            entries: [],
            planeUsed: active.label,
            error: shellErr?.message || 'Unable to list folder over WebUSB ADB.',
          };
        }
      }
    }

    if (active.plane === 'host_bridge_adb') {
      const res = await sharedHostWsClient.adbListFiles(cleanPath, serial || undefined);
      if (!res.ok) {
        return {
          ok: false,
          remotePath: cleanPath,
          entries: [],
          planeUsed: active.label,
          error: res.stderr || res.error || 'Could not list Android directory via Host Bridge.',
        };
      }
      const mapped = sortPhoneItems(
        (res.entries || []).map((e) => ({
          name: e.name,
          fullPath: joinPosixPath(res.remotePath || cleanPath, e.name),
          isDirectory: e.isDirectory,
          sizeBytes: null,
          sizeText: e.isDirectory ? 'DIR' : e.sizeText || '—',
          permissions: e.permissions || '',
        }))
      );
      return {
        ok: true,
        remotePath: res.remotePath || cleanPath,
        entries: mapped,
        planeUsed: active.label,
      };
    }

    return {
      ok: false,
      remotePath: cleanPath,
      entries: [],
      planeUsed: active.label,
      error: 'Connect a phone via WebUSB ADB or Host Bridge first.',
    };
  }

  async createPhoneFolder(
    parentDir: string,
    folderName: string,
    serial?: string,
    preferred: FileTransferPlane = 'auto'
  ): Promise<{ ok: boolean; remotePath: string; error?: string }> {
    const targetPath = joinPosixPath(parentDir, sanitizeTransferFileName(folderName));
    const active = this.resolveActivePlane(preferred);
    if (active.plane === 'webusb_sync') {
      try {
        await sharedWebUsbAdb.shell(`mkdir -p '${escapeSingleQuotesShell(targetPath)}'`);
        unifiedSystemStream.publish({
          sourceTool: 'FileTransfer',
          plane: 'adb',
          level: 'info',
          ok: true,
          action: 'Create Folder',
          output: `Created phone folder ${targetPath}`,
          osiLayer: 7,
        });
        return { ok: true, remotePath: targetPath };
      } catch (err: any) {
        return { ok: false, remotePath: targetPath, error: err?.message || 'mkdir failed' };
      }
    }
    if (active.plane === 'host_bridge_adb') {
      const res = await sharedHostWsClient.adbMakeDir(targetPath, serial || undefined);
      if (res.ok) {
        unifiedSystemStream.publish({
          sourceTool: 'FileTransfer',
          plane: 'host',
          level: 'info',
          ok: true,
          action: 'Create Folder',
          output: `Created phone folder ${targetPath}`,
          osiLayer: 7,
        });
      }
      return {
        ok: res.ok,
        remotePath: targetPath,
        error: res.ok ? undefined : res.stderr || res.error || 'mkdir failed',
      };
    }
    return { ok: false, remotePath: targetPath, error: 'No active file channel.' };
  }

  async deletePhoneFile(
    remotePath: string,
    serial?: string,
    preferred: FileTransferPlane = 'auto'
  ): Promise<{ ok: boolean; error?: string }> {
    if (isProtectedRemotePath(remotePath)) {
      return { ok: false, error: `Refusing to delete protected folder "${remotePath}".` };
    }
    const active = this.resolveActivePlane(preferred);
    if (active.plane === 'webusb_sync') {
      try {
        await sharedWebUsbAdb.shell(`rm -f '${escapeSingleQuotesShell(remotePath)}'`);
        return { ok: true };
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Delete failed' };
      }
    }
    if (active.plane === 'host_bridge_adb') {
      const res = await sharedHostWsClient.adbDeleteFile(remotePath, serial || undefined);
      return { ok: res.ok, error: res.ok ? undefined : res.stderr || res.error || 'Delete failed' };
    }
    return { ok: false, error: 'No active file channel.' };
  }

  async pushBrowserFileToPhone(
    file: { name: string; bytes: Uint8Array },
    remoteDir = '/sdcard/Download',
    serial?: string,
    preferred: FileTransferPlane = 'auto'
  ): Promise<{ ok: boolean; destPath: string; sha256: string; error?: string }> {
    const cleanName = sanitizeTransferFileName(file.name);
    const destPath = joinPosixPath(remoteDir, cleanName);
    const active = this.resolveActivePlane(preferred);
    const sha256 = await computeSha256Hex(file.bytes);
    const t0 = Date.now();

    const job = this.createJob({
      fileName: cleanName,
      direction: 'browser_to_phone',
      sourceLabel: 'Browser Picker / Drop',
      targetLabel: destPath,
      transportUsed: active.transportTag,
      totalBytes: file.bytes.byteLength,
      sha256,
    });

    try {
      if (active.plane === 'webusb_sync') {
        await sharedWebUsbAdb.syncPush(destPath, file.bytes, (sent, total) => {
          const pct = total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 100;
          this.updateJob(job.id, { transferredBytes: sent, percent: pct });
        });
      } else if (active.plane === 'host_bridge_adb') {
        const tempRel = `_browser_stage/${cleanName}`;
        this.updateJob(job.id, {
          transferredBytes: Math.round(file.bytes.byteLength * 0.3),
          percent: 30,
        });
        const writeRes = await sharedHostWsClient.writeHostTextFile(
          tempRel,
          uint8ArrayToBase64(file.bytes)
        );
        if (!writeRes.ok) {
          throw new Error(writeRes.stderr || writeRes.error || 'Staging upload to Host Bridge failed.');
        }
        this.updateJob(job.id, {
          transferredBytes: Math.round(file.bytes.byteLength * 0.65),
          percent: 65,
        });
        const pushRes = await sharedHostWsClient.adbPushFile(tempRel, destPath, serial || undefined);
        if (!pushRes.ok) {
          throw new Error(pushRes.stderr || pushRes.error || 'Host Bridge adb push failed.');
        }
      } else {
        throw new Error('No live WebUSB ADB or Host Bridge channel available.');
      }

      const durationMs = Math.max(1, Date.now() - t0);
      this.updateJob(job.id, {
        status: 'completed',
        transferredBytes: file.bytes.byteLength,
        percent: 100,
        completedAtIso: new Date().toISOString(),
        durationMs,
      });
      unifiedSystemStream.publish({
        sourceTool: 'FileTransfer',
        plane: active.plane === 'webusb_sync' ? 'adb' : 'host',
        level: 'success',
        ok: true,
        action: `Push ${cleanName}`,
        output: `Pushed ${cleanName} (${formatByteSize(file.bytes.byteLength)}) -> ${destPath}`,
        osiLayer: 7,
        durationMs,
      });
      return { ok: true, destPath, sha256 };
    } catch (err: any) {
      const msg = err?.message || 'File push failed.';
      this.updateJob(job.id, {
        status: 'failed',
        error: msg,
        completedAtIso: new Date().toISOString(),
        durationMs: Math.max(1, Date.now() - t0),
      });
      unifiedSystemStream.publish({
        sourceTool: 'FileTransfer',
        plane: 'adb',
        level: 'error',
        ok: false,
        action: `Push ${cleanName}`,
        output: `Push failed (${cleanName}): ${msg}`,
        osiLayer: 7,
      });
      return { ok: false, destPath, sha256, error: msg };
    }
  }

  async pullPhoneFileToBrowser(
    remotePath: string,
    expectedBytes = 0,
    serial?: string,
    preferred: FileTransferPlane = 'auto',
    autoDownload = true
  ): Promise<{ ok: boolean; fileName: string; bytes?: Uint8Array; sha256?: string; error?: string }> {
    const cleanName = sanitizeTransferFileName(remotePath);
    const active = this.resolveActivePlane(preferred);
    const t0 = Date.now();

    const job = this.createJob({
      fileName: cleanName,
      direction: 'phone_to_browser',
      sourceLabel: remotePath,
      targetLabel: 'Browser Downloads',
      transportUsed: active.transportTag,
      totalBytes: expectedBytes,
    });

    try {
      let bytes: Uint8Array;

      if (active.plane === 'webusb_sync') {
        bytes = await sharedWebUsbAdb.syncPull(remotePath, (received) => {
          const total = Math.max(expectedBytes, received);
          const pct = total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 50;
          this.updateJob(job.id, { transferredBytes: received, totalBytes: total, percent: pct });
        });
      } else if (active.plane === 'host_bridge_adb') {
        const tempRel = `_browser_pulls/${cleanName}`;
        this.updateJob(job.id, { percent: 25 });
        const pullRes = await sharedHostWsClient.adbPullFile(remotePath, tempRel, serial || undefined);
        if (!pullRes.ok) {
          throw new Error(pullRes.stderr || pullRes.error || 'Host Bridge adb pull failed.');
        }
        this.updateJob(job.id, { percent: 65 });
        const readRes = await sharedHostWsClient.readHostFileBase64(tempRel);
        if (!readRes.ok || !readRes.contentBase64) {
          throw new Error(readRes.stderr || readRes.error || 'Could not stream pulled file to browser.');
        }
        bytes = base64ToUint8Array(readRes.contentBase64);
      } else {
        throw new Error('No live WebUSB ADB or Host Bridge channel available.');
      }

      const sha256 = await computeSha256Hex(bytes);
      if (autoDownload) {
        triggerBrowserDownload(bytes, cleanName);
      }
      const durationMs = Math.max(1, Date.now() - t0);
      this.updateJob(job.id, {
        status: 'completed',
        totalBytes: bytes.byteLength,
        transferredBytes: bytes.byteLength,
        percent: 100,
        sha256,
        completedAtIso: new Date().toISOString(),
        durationMs,
      });
      unifiedSystemStream.publish({
        sourceTool: 'FileTransfer',
        plane: active.plane === 'webusb_sync' ? 'adb' : 'host',
        level: 'success',
        ok: true,
        action: `Pull ${cleanName}`,
        output: `Pulled ${cleanName} (${formatByteSize(bytes.byteLength)}) from ${remotePath}`,
        osiLayer: 7,
        durationMs,
      });
      return { ok: true, fileName: cleanName, bytes, sha256 };
    } catch (err: any) {
      const msg = err?.message || 'File pull failed.';
      this.updateJob(job.id, {
        status: 'failed',
        error: msg,
        completedAtIso: new Date().toISOString(),
        durationMs: Math.max(1, Date.now() - t0),
      });
      unifiedSystemStream.publish({
        sourceTool: 'FileTransfer',
        plane: 'adb',
        level: 'error',
        ok: false,
        action: `Pull ${cleanName}`,
        output: `Pull failed (${cleanName}): ${msg}`,
        osiLayer: 7,
      });
      return { ok: false, fileName: cleanName, error: msg };
    }
  }

  async listHostDirectory(relPath = ''): Promise<{
    ok: boolean;
    currentPath: string;
    benchRoot: string;
    entries: UnifiedHostFileItem[];
    error?: string;
  }> {
    if (!sharedHostWsClient.isReady()) {
      return {
        ok: false,
        currentPath: relPath,
        benchRoot: '~/PowerStageBench',
        entries: [],
        error: 'Host Bridge is not connected.',
      };
    }
    const res = await sharedHostWsClient.listHostFiles(relPath);
    if (!res.ok) {
      return {
        ok: false,
        currentPath: relPath,
        benchRoot: res.benchRoot || '~/PowerStageBench',
        entries: [],
        error: res.stderr || res.error || 'Could not list computer bench folder.',
      };
    }
    const currentPath = res.currentPath || '';
    const entries: UnifiedHostFileItem[] = (res.entries || [])
      .map((e) => ({
        name: e.name,
        relPath: currentPath ? `${currentPath}/${e.name}` : e.name,
        isDirectory: e.isDirectory,
        sizeBytes: e.size || 0,
        sizeText: e.isDirectory ? 'DIR' : formatByteSize(e.size || 0),
        modifiedIso: e.modifiedIso || '',
      }))
      .sort((a, b) => (a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : a.name.localeCompare(b.name)));

    return {
      ok: true,
      currentPath,
      benchRoot: res.benchRoot || '~/PowerStageBench',
      entries,
    };
  }

  async pushHostFileToPhone(
    localRelPath: string,
    remoteDir: string,
    sizeBytes = 0,
    serial?: string
  ): Promise<{ ok: boolean; destPath: string; error?: string }> {
    const cleanName = sanitizeTransferFileName(localRelPath);
    const destPath = joinPosixPath(remoteDir, cleanName);
    const t0 = Date.now();
    const isRelay = sharedHostWsClient.getSnapshot().transportMode === 'wss_switchboard_relay';
    const job = this.createJob({
      fileName: cleanName,
      direction: 'host_to_phone',
      sourceLabel: `Host/${localRelPath}`,
      targetLabel: destPath,
      transportUsed: isRelay ? 'Switchboard Relay' : 'Host Bridge ADB',
      totalBytes: sizeBytes,
    });
    const res = await sharedHostWsClient.adbPushFile(localRelPath, destPath, serial || undefined);
    const durationMs = Math.max(1, Date.now() - t0);
    if (res.ok) {
      this.updateJob(job.id, {
        status: 'completed',
        transferredBytes: sizeBytes,
        percent: 100,
        completedAtIso: new Date().toISOString(),
        durationMs,
      });
      return { ok: true, destPath };
    }
    const err = res.stderr || res.error || 'Host ADB push failed.';
    this.updateJob(job.id, {
      status: 'failed',
      error: err,
      completedAtIso: new Date().toISOString(),
      durationMs,
    });
    return { ok: false, destPath, error: err };
  }

  async pullPhoneFileToHost(
    remotePath: string,
    targetHostDirRel = '',
    serial?: string
  ): Promise<{ ok: boolean; localRelPath: string; error?: string }> {
    const cleanName = sanitizeTransferFileName(remotePath);
    const localRelPath = targetHostDirRel ? `${targetHostDirRel}/${cleanName}` : cleanName;
    const t0 = Date.now();
    const isRelay = sharedHostWsClient.getSnapshot().transportMode === 'wss_switchboard_relay';
    const job = this.createJob({
      fileName: cleanName,
      direction: 'phone_to_host',
      sourceLabel: remotePath,
      targetLabel: `Host/${localRelPath}`,
      transportUsed: isRelay ? 'Switchboard Relay' : 'Host Bridge ADB',
      totalBytes: 0,
    });
    const res = await sharedHostWsClient.adbPullFile(remotePath, localRelPath, serial || undefined);
    const durationMs = Math.max(1, Date.now() - t0);
    if (res.ok) {
      this.updateJob(job.id, {
        status: 'completed',
        percent: 100,
        completedAtIso: new Date().toISOString(),
        durationMs,
      });
      return { ok: true, localRelPath };
    }
    const err = res.stderr || res.error || 'Host ADB pull failed.';
    this.updateJob(job.id, {
      status: 'failed',
      error: err,
      completedAtIso: new Date().toISOString(),
      durationMs,
    });
    return { ok: false, localRelPath, error: err };
  }

  async downloadHostFileToBrowser(relPath: string): Promise<{ ok: boolean; error?: string }> {
    const cleanName = sanitizeTransferFileName(relPath);
    const t0 = Date.now();
    const isRelay = sharedHostWsClient.getSnapshot().transportMode === 'wss_switchboard_relay';
    const job = this.createJob({
      fileName: cleanName,
      direction: 'host_to_browser',
      sourceLabel: `Host/${relPath}`,
      targetLabel: 'Browser Downloads',
      transportUsed: isRelay ? 'Switchboard Relay' : 'Host Bridge ADB',
      totalBytes: 0,
    });
    const res = await sharedHostWsClient.readHostFileBase64(relPath);
    const durationMs = Math.max(1, Date.now() - t0);
    if (!res.ok || !res.contentBase64) {
      const err = res.stderr || res.error || 'Could not download file from Host Bridge.';
      this.updateJob(job.id, {
        status: 'failed',
        error: err,
        completedAtIso: new Date().toISOString(),
        durationMs,
      });
      return { ok: false, error: err };
    }
    const bytes = base64ToUint8Array(res.contentBase64);
    triggerBrowserDownload(bytes, cleanName);
    this.updateJob(job.id, {
      status: 'completed',
      totalBytes: bytes.byteLength,
      transferredBytes: bytes.byteLength,
      percent: 100,
      sha256: res.sha256,
      completedAtIso: new Date().toISOString(),
      durationMs,
    });
    return { ok: true };
  }

  async uploadBrowserFileToHost(
    file: { name: string; bytes: Uint8Array },
    targetHostDirRel = ''
  ): Promise<{ ok: boolean; relPath: string; error?: string }> {
    const cleanName = sanitizeTransferFileName(file.name);
    const relPath = targetHostDirRel ? `${targetHostDirRel}/${cleanName}` : cleanName;
    const t0 = Date.now();
    const isRelay = sharedHostWsClient.getSnapshot().transportMode === 'wss_switchboard_relay';
    const job = this.createJob({
      fileName: cleanName,
      direction: 'browser_to_host',
      sourceLabel: 'Browser Drop',
      targetLabel: `Host/${relPath}`,
      transportUsed: isRelay ? 'Switchboard Relay' : 'Host Bridge ADB',
      totalBytes: file.bytes.byteLength,
    });
    const res = await sharedHostWsClient.writeHostTextFile(relPath, uint8ArrayToBase64(file.bytes));
    const durationMs = Math.max(1, Date.now() - t0);
    if (res.ok) {
      this.updateJob(job.id, {
        status: 'completed',
        transferredBytes: file.bytes.byteLength,
        percent: 100,
        completedAtIso: new Date().toISOString(),
        durationMs,
      });
      return { ok: true, relPath };
    }
    const err = res.stderr || res.error || 'Upload to Host Bench failed.';
    this.updateJob(job.id, {
      status: 'failed',
      error: err,
      completedAtIso: new Date().toISOString(),
      durationMs,
    });
    return { ok: false, relPath, error: err };
  }
}

export const sharedFileTransferEngine = new FileTransferEngine();
