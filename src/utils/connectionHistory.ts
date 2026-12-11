/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  classifyOsiLayerForEvent,
  unifiedSystemStream,
  type OsiLayerNum,
  type UnifiedStreamPlane,
} from './unifiedSystemStream';

export type ConnectionPlane =
  | 'adb'
  | 'fastboot'
  | 'ios_usbmux'
  | 'mtp'
  | 'aoa'
  | 'serial'
  | 'hid'
  | 'host_bridge'
  | 'firebase'
  | 'runtime';

export type ConnectionOutcome = 'success' | 'error' | 'blocked' | 'cancelled';

export interface ConnectionHistoryEntry {
  id: string;
  timestampIso: string;
  plane: ConnectionPlane;
  action: string;
  outcome: ConnectionOutcome;
  target: string;
  errorName?: string;
  message: string;
  probableCause?: string;
  recommendedFix?: string;
  fixCommand?: string;
  count?: number;
  resolved?: boolean;
  osiLayer?: OsiLayerNum;
  osiName?: string;
}

export interface ServerErrorLogSummary {
  id: string;
  timestampIso: string;
  level: 'error' | 'warn';
  method: string;
  route: string;
  status: number;
  code: string;
  message: string;
}

export interface LiveConnectionDiagnostics {
  checkedAtIso: string;
  origin: string;
  isSecureContext: boolean;
  inIframe: boolean;
  webUsbSupported: boolean;
  pairedUsbCount: number;
  pairedUsbNames: string[];
  webSerialSupported: boolean;
  pairedSerialCount: number;
  webHidSupported: boolean;
  pairedHidCount: number;
  swRegistrationsCount: number;
  swScriptUrls: string[];
  hostBridgeOnline: boolean;
  hostBridgeUrl: string;
  hostBridgeError?: string;
  hostBridgeLatencyMs?: number;
  adbRsaKeyPresent: boolean;
  serverLogsCount: number;
  serverLogs: ServerErrorLogSummary[];
  serverLogsAuthStatus?: 'ok' | 'unauthenticated' | 'forbidden';
  geminiKeyConfigured: boolean;
}

const HISTORY_STORAGE_KEY = 'powerstage_connection_history_v1';
const MAX_HISTORY_ENTRIES = 150;

let listeners = new Set<() => void>();
let globalCaptureInstalled = false;
let cachedEntries: ConnectionHistoryEntry[] | null = null;
let authHeadersProvider: (() => Promise<Record<string, string>>) | null = null;

export function registerConnectionDiagnosticsAuthProvider(
  provider: (() => Promise<Record<string, string>>) | null
): void {
  authHeadersProvider = provider;
}

function collapseStoredDuplicates(list: ConnectionHistoryEntry[]): ConnectionHistoryEntry[] {
  const deduped: ConnectionHistoryEntry[] = [];
  const problemIndex = new Map<string, number>();

  for (const item of list) {
    if (item.outcome === 'error' || item.outcome === 'blocked') {
      const key = `${item.plane}|${item.action}|${item.target}|${item.message}`;
      const existingIdx = problemIndex.get(key);
      if (existingIdx !== undefined) {
        const existing = deduped[existingIdx];
        deduped[existingIdx] = {
          ...existing,
          count: (existing.count || 1) + (item.count || 1),
          resolved: existing.resolved && item.resolved,
        };
        continue;
      }
      problemIndex.set(key, deduped.length);
    }
    deduped.push(item);
  }
  return deduped.slice(0, MAX_HISTORY_ENTRIES);
}

function readStorageEntries(): ConnectionHistoryEntry[] {
  if (cachedEntries !== null) return cachedEntries;
  try {
    if (typeof localStorage === 'undefined') {
      cachedEntries = [];
      return cachedEntries;
    }
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) {
      cachedEntries = [];
      return cachedEntries;
    }
    const parsed = JSON.parse(raw);
    const rawList = Array.isArray(parsed) ? (parsed as ConnectionHistoryEntry[]) : [];
    const normalized = rawList.map((entry) => {
      const isLoopbackHostStandby =
        entry?.plane === 'host_bridge' &&
        !entry.resolved &&
        /127\.0\.0\.1|localhost/i.test(`${entry.target || ''} ${entry.message || ''}`) &&
        /failed to fetch|host bridge|probe|health|ping|standby|offline/i.test(
          `${entry.action || ''} ${entry.message || ''}`
        );
      return isLoopbackHostStandby ? { ...entry, resolved: true } : entry;
    });
    const collapsed = collapseStoredDuplicates(normalized);
    cachedEntries = collapsed;
    if (collapsed.length !== rawList.length || normalized.some((item, idx) => item !== rawList[idx])) {
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(collapsed));
      } catch {
        // ignore quota errors
      }
    }
    return cachedEntries;
  } catch {
    cachedEntries = [];
    return cachedEntries;
  }
}

function writeStorageEntries(entries: ConnectionHistoryEntry[]): void {
  const trimmed = entries.slice(0, MAX_HISTORY_ENTRIES);
  cachedEntries = trimmed;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota / private browsing errors
  }
}

function emitHistoryChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber render errors
    }
  }
}

export function getConnectionHistory(): ConnectionHistoryEntry[] {
  return readStorageEntries();
}

export function getActiveConnectionProblems(): ConnectionHistoryEntry[] {
  return readStorageEntries().filter(
    (e) => !e.resolved && (e.outcome === 'error' || e.outcome === 'blocked')
  );
}

export function getActiveConnectionProblemCount(): number {
  return getActiveConnectionProblems().length;
}

export function resolveConnectionProblems(plane?: ConnectionPlane): void {
  const current = readStorageEntries();
  let changed = false;
  const next = current.map((entry) => {
    if (
      !entry.resolved &&
      (entry.outcome === 'error' || entry.outcome === 'blocked') &&
      (!plane || entry.plane === plane)
    ) {
      changed = true;
      return { ...entry, resolved: true };
    }
    return entry;
  });
  if (changed) {
    writeStorageEntries(next);
    emitHistoryChange();
  }
}

export function clearConnectionHistory(): void {
  writeStorageEntries([]);
  emitHistoryChange();
}

export function subscribeConnectionHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isRunningInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function diagnoseConnectionFailure(params: {
  plane: ConnectionPlane;
  errorName?: string;
  message: string;
  inIframe?: boolean;
}): {
  outcome: ConnectionOutcome;
  probableCause: string;
  recommendedFix: string;
  fixCommand?: string;
} {
  const errName = (params.errorName || '').trim();
  const msg = (params.message || '').trim();
  const lower = `${errName} ${msg}`.toLowerCase();
  const inIframe = params.inIframe ?? isRunningInsideIframe();

  if (
    errName === 'NotFoundError' ||
    lower.includes('no device selected') ||
    lower.includes('canceled by user') ||
    lower.includes('cancelled by user')
  ) {
    return {
      outcome: 'cancelled',
      probableCause: 'Browser device picker was closed before selecting a device (or no device matched filter).',
      recommendedFix:
        'Verify USB data cable (not charge-only), unlock the phone/iPad screen, and pick the device in Chrome’s chooser popup.',
    };
  }

  if (
    lower.includes('permissions policy') ||
    lower.includes('disallowed by permissions') ||
    (errName === 'SecurityError' && inIframe && !lower.includes('claim'))
  ) {
    return {
      outcome: 'blocked',
      probableCause: 'Embedded preview iframe Permissions-Policy blocked direct hardware/browser API access.',
      recommendedFix:
        'Click "Open Full Chrome Tab" to launch PowerStage Pro outside the AI Studio iframe.',
    };
  }

  if (params.plane === 'ios_usbmux') {
    if (
      errName === 'SecurityError' ||
      errName === 'NetworkError' ||
      lower.includes('usbmuxd') ||
      lower.includes('apple mobile device') ||
      lower.includes('claim') ||
      lower.includes('access denied') ||
      lower.includes('busy')
    ) {
      return {
        outcome: 'blocked',
        probableCause:
          'Host OS Apple daemon (macOS usbmuxd / Windows Apple Mobile Device Service / Linux usbmuxd) holds an exclusive lock on the iPad/iPhone USB interface.',
        recommendedFix:
          'Fastest path for iPad provisioning: start the Host Companion Bridge (Track 1) which speaks directly to OS usbmuxd via ideviceinfo/idevicepair — OR pause host usbmuxd to unlock raw WebUSB.',
        fixCommand: 'sudo killall -STOP -c usbmuxd',
      };
    }
    if (lower.includes('tls') || lower.includes('plist') || lower.includes('no usb reply') || lower.includes('no response')) {
      return {
        outcome: 'error',
        probableCause:
          'Apple Lockdown TCP/TLS framing requires host usbmuxd relay (raw iPad USB bulk endpoints speak binary mux v2 until bridged).',
        recommendedFix:
          'Use "Host Companion Bridge" in Apple iOS Hub (Track 1) or generate/download your signed .mobileconfig Wi-Fi + WebClip provisioning profile directly.',
      };
    }
  }

  if (params.plane === 'adb' || params.plane === 'fastboot' || params.plane === 'mtp') {
    if (
      errName === 'SecurityError' ||
      errName === 'NetworkError' ||
      lower.includes('unable to claim interface') ||
      lower.includes('access denied') ||
      lower.includes('busy') ||
      lower.includes('protected class')
    ) {
      return {
        outcome: 'blocked',
        probableCause:
          'Another program on this computer (adb daemon, Android Studio, Samsung Smart Switch, Scrcpy, or OS MTP file mount) already claimed the USB interface.',
        recommendedFix:
          'Run "adb kill-server" on your PC (and unmount phone storage if MTP), unplug/replug USB-C cable, or use Host Companion Bridge.',
        fixCommand: 'adb kill-server',
      };
    }

    if (lower.includes('no active adb interface') || lower.includes('0xff/0x42/0x01')) {
      return {
        outcome: 'error',
        probableCause: 'Phone did not expose ADB interface (0xFF/0x42/0x01) — usually Charging-Only mode or USB Debugging disabled.',
        recommendedFix:
          'On the phone: Enable Developer Options -> USB Debugging, and switch USB notification mode from "Charging Only" to "File Transfer (MTP)". Or use "Other USB Modes (Serial / MTP / AOA)".',
      };
    }

    if (lower.includes('rsa') || lower.includes('timed out')) {
      return {
        outcome: 'error',
        probableCause:
          'Device either did not show/accept the USB Debugging RSA Allow prompt in time, or USB pipe stalled.',
        recommendedFix:
          'Unlock the phone screen, tap "Revoke USB debugging authorizations" in Developer Options, reconnect, or test Serial AT / AOA / MTP modes with zero RSA prompt needed.',
      };
    }
  }

  if (params.plane === 'host_bridge') {
    if (lower.includes('401') || lower.includes('token')) {
      return {
        outcome: 'blocked',
        probableCause: 'Browser Host Bridge token does not match the running node powerstage-host-bridge.mjs process.',
        recommendedFix:
          'Sync your browser Host Bridge token with the running process or restart the script using the copied POWERSTAGE_BRIDGE_TOKEN command.',
      };
    }
    return {
      outcome: 'error',
      probableCause: inIframe
        ? 'Host Companion script is not running on 127.0.0.1:8765, OR preview iframe Private Network Access (PNA) blocked http://127.0.0.1.'
        : 'Host Companion script (powerstage-host-bridge.mjs) is not running on 127.0.0.1:8765.',
      recommendedFix:
        'Download & run `node powerstage-host-bridge.mjs` on your computer. If running inside an iframe, pop out into a Full Chrome Tab first.',
      fixCommand: 'node powerstage-host-bridge.mjs',
    };
  }

  if (params.plane === 'hid') {
    return {
      outcome: lower.includes('protected') || errName === 'SecurityError' ? 'blocked' : 'error',
      probableCause:
        'Chrome/OS restricts exclusive WebHID open() on OS-protected top-level collections (Keyboard, Mouse, Digitizer, FIDO) or requires full non-iframe context.',
      recommendedFix:
        'Use passive HID collection inspection (safe mode) or open in a Full Chrome Tab on Desktop Chrome/Edge.',
    };
  }

  if (params.plane === 'serial') {
    return {
      outcome: lower.includes('not supported') || errName === 'SecurityError' ? 'blocked' : 'error',
      probableCause:
        'COM/Serial port is busy in another terminal/driver, or browser lacks WebSerial permission (Android Chrome does not expose navigator.serial).',
      recommendedFix:
        'Close conflicting serial monitors/Odin/QPST tools and run in Desktop Chrome or Edge (Full Tab).',
    };
  }

  return {
    outcome: 'error',
    probableCause: msg || 'Unexpected transport or runtime exception.',
    recommendedFix: inIframe
      ? 'Try popping out into a Full Chrome Tab and clearing stale Service Worker caches if behavior persists.'
      : 'Check USB cable, hardware mode, and Host Companion status.',
  };
}

function mapConnectionPlaneToStreamPlane(plane: ConnectionPlane): UnifiedStreamPlane {
  switch (plane) {
    case 'adb':
      return 'adb';
    case 'fastboot':
      return 'fastboot';
    case 'ios_usbmux':
      return 'ios';
    case 'serial':
      return 'serial';
    case 'hid':
      return 'hid';
    case 'mtp':
    case 'aoa':
      return 'universal';
    case 'host_bridge':
      return 'host';
    case 'firebase':
      return 'firebase';
    default:
      return 'runtime';
  }
}

export function recordConnectionEvent(input: {
  plane: ConnectionPlane;
  action: string;
  outcome?: ConnectionOutcome;
  target?: string;
  errorName?: string;
  message: string;
  probableCause?: string;
  recommendedFix?: string;
  fixCommand?: string;
}): ConnectionHistoryEntry {
  const inIframe = isRunningInsideIframe();
  const diagnosed =
    input.outcome === 'success'
      ? {
          outcome: 'success' as const,
          probableCause: input.probableCause,
          recommendedFix: input.recommendedFix,
          fixCommand: input.fixCommand,
        }
      : diagnoseConnectionFailure({
          plane: input.plane,
          errorName: input.errorName,
          message: input.message,
          inIframe,
        });

  const outcome = input.outcome || diagnosed.outcome;
  const osi = classifyOsiLayerForEvent({
    plane: input.plane,
    message: `${input.action} ${input.message}`,
    errorName: input.errorName,
  });

  const entry: ConnectionHistoryEntry = {
    id: `conn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestampIso: new Date().toISOString(),
    plane: input.plane,
    action: input.action,
    outcome,
    target: input.target || 'Unknown Target',
    errorName: input.errorName,
    message: input.message,
    probableCause: input.probableCause || diagnosed.probableCause,
    recommendedFix: input.recommendedFix || diagnosed.recommendedFix,
    fixCommand: input.fixCommand || diagnosed.fixCommand,
    count: 1,
    resolved: outcome === 'success' || outcome === 'cancelled',
    osiLayer: osi.layer,
    osiName: osi.name,
  };

  let existing = readStorageEntries();

  // Auto-resolve earlier unresolved errors on the same plane once that plane succeeds
  if (outcome === 'success') {
    existing = existing.map((item) =>
      item.plane === entry.plane && !item.resolved && (item.outcome === 'error' || item.outcome === 'blocked')
        ? { ...item, resolved: true }
        : item
    );
  }

  const isExpectedLocalHostStandby =
    outcome !== 'success' &&
    ((entry.plane === 'host_bridge' &&
      (/127\.0\.0\.1|localhost|:8765|:8766/i.test(`${entry.target} ${entry.message}`) ||
        /probe|health|ping|standby|failed to fetch|mixed content|workstation host bridge/i.test(
          `${entry.action} ${entry.message}`
        ))) ||
      /hardware required|no live hardware|no physical android|waiting for handset|not detected over adb yet|no device selected|cancelled/i.test(
        `${entry.action} ${entry.message}`
      ));

  // Collapse identical repeating errors/blocked events anywhere in the recent buffer
  if (outcome === 'error' || outcome === 'blocked') {
    const matchIdx = existing.findIndex(
      (item) =>
        item.plane === entry.plane &&
        item.action === entry.action &&
        item.outcome === entry.outcome &&
        item.target === entry.target &&
        item.message === entry.message
    );
    if (matchIdx >= 0) {
      const prev = existing[matchIdx];
      const merged: ConnectionHistoryEntry = {
        ...entry,
        id: prev.id,
        count: (prev.count || 1) + 1,
        resolved: isExpectedLocalHostStandby ? true : false,
      };
      const rest = existing.filter((_, idx) => idx !== matchIdx);
      writeStorageEntries([merged, ...rest]);
      emitHistoryChange();
      if (!isExpectedLocalHostStandby) {
        unifiedSystemStream.publish({
          plane: mapConnectionPlaneToStreamPlane(entry.plane),
          sourceTool: 'ConnectionHistory',
          level: outcome === 'blocked' ? 'warn' : 'error',
          action: `${entry.action} (${merged.count}x)`,
          output: entry.message,
          modeTag: outcome.toUpperCase(),
          ok: false,
          osiLayer: osi.layer,
          errorName: entry.errorName,
        });
      }
      return merged;
    }
  } else {
    const latest = existing[0];
    if (
      latest &&
      latest.plane === entry.plane &&
      latest.action === entry.action &&
      latest.outcome === entry.outcome &&
      latest.target === entry.target &&
      latest.message === entry.message
    ) {
      const latestTs = Date.parse(latest.timestampIso);
      if (Number.isFinite(latestTs) && Date.now() - latestTs < 10_000) {
        return latest;
      }
    }
  }

  writeStorageEntries([entry, ...existing]);
  emitHistoryChange();
  unifiedSystemStream.publish({
    plane: mapConnectionPlaneToStreamPlane(entry.plane),
    sourceTool: 'ConnectionHistory',
    level: isExpectedLocalHostStandby
      ? 'info'
      : outcome === 'success'
        ? 'success'
        : outcome === 'cancelled'
          ? 'info'
          : 'error',
    action: entry.action,
    output: isExpectedLocalHostStandby
      ? 'Workstation Host Bridge (8765) standby — start local companion only if workstation commands are needed.'
      : entry.message,
    modeTag: isExpectedLocalHostStandby ? 'STANDBY' : outcome.toUpperCase(),
    ok: isExpectedLocalHostStandby || outcome === 'success' || outcome === 'cancelled',
    osiLayer: osi.layer,
    errorName: entry.errorName,
  });
  return entry;
}

export function installGlobalErrorCapture(): void {
  if (globalCaptureInstalled || typeof window === 'undefined') return;
  globalCaptureInstalled = true;

  window.addEventListener('error', (event) => {
    const err = event?.error;
    const message = err?.message || event?.message || 'Unhandled window error';
    // Ignore benign browser ResizeObserver & disabled Vite HMR WebSocket noise
    if (
      message.includes('ResizeObserver loop') ||
      /vite|hmr|websocket closed without opened/i.test(message)
    ) {
      return;
    }
    recordConnectionEvent({
      plane: 'runtime',
      action: 'Uncaught Window Error',
      outcome: 'error',
      target: event?.filename ? `${event.filename.split('/').pop()}:${event.lineno}` : 'window',
      errorName: err?.name || 'Error',
      message,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    const errName = reason?.name || 'UnhandledRejection';
    const message =
      reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : JSON.stringify(reason || 'Promise rejected');
    // Ignore user cancelling WebUSB/WebSerial/WebHID pickers, AbortController probe timeouts, and disabled HMR WebSocket noise
    if (
      errName === 'NotFoundError' ||
      errName === 'AbortError' ||
      /the user aborted a request|signal is aborted|resizeobserver|vite|hmr|websocket closed without opened/i.test(message)
    ) {
      return;
    }
    recordConnectionEvent({
      plane: 'runtime',
      action: 'Unhandled Async Promise Rejection',
      outcome: 'error',
      target: 'async_task',
      errorName: errName,
      message,
    });
  });
}

export async function unregisterServiceWorkersAndClearCaches(): Promise<{
  unregisteredCount: number;
  clearedCachesCount: number;
}> {
  let unregisteredCount = 0;
  let clearedCachesCount = 0;

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        const ok = await reg.unregister().catch(() => false);
        if (ok) unregisteredCount += 1;
      }
    } catch {
      // ignore SW access restriction
    }
  }

  if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
    try {
      const keys = await caches.keys();
      for (const key of keys) {
        const deleted = await caches.delete(key).catch(() => false);
        if (deleted) clearedCachesCount += 1;
      }
    } catch {
      // ignore cache API restrictions
    }
  }

  recordConnectionEvent({
    plane: 'runtime',
    action: 'Reset Service Workers & Caches',
    outcome: 'success',
    target: typeof window !== 'undefined' ? window.location.origin : 'app',
    message: `Unregistered ${unregisteredCount} Service Worker(s) and cleared ${clearedCachesCount} cache bucket(s).`,
  });

  return { unregisteredCount, clearedCachesCount };
}

export async function runLiveConnectionDiagnostics(): Promise<LiveConnectionDiagnostics> {
  const checkedAtIso = new Date().toISOString();
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
  const isSecureContext = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;
  const inIframe = isRunningInsideIframe();

  let webUsbSupported = false;
  let pairedUsbNames: string[] = [];
  try {
    const usb = (navigator as any)?.usb;
    webUsbSupported = Boolean(usb && typeof usb.requestDevice === 'function');
    if (usb && typeof usb.getDevices === 'function') {
      const devs: any[] = (await usb.getDevices()) || [];
      pairedUsbNames = devs.map((d) => {
        const vid = typeof d?.vendorId === 'number' ? d.vendorId.toString(16).padStart(4, '0') : '????';
        const pid = typeof d?.productId === 'number' ? d.productId.toString(16).padStart(4, '0') : '????';
        return `${d?.productName || 'USB Device'} (0x${vid}:0x${pid})`;
      });
    }
  } catch {
    // WebUSB blocked or unavailable
  }

  let webSerialSupported = false;
  let pairedSerialCount = 0;
  try {
    const serial = (navigator as any)?.serial;
    webSerialSupported = Boolean(serial && typeof serial.requestPort === 'function');
    if (serial && typeof serial.getPorts === 'function') {
      const ports: any[] = (await serial.getPorts()) || [];
      pairedSerialCount = ports.length;
    }
  } catch {
    // ignore
  }

  let webHidSupported = false;
  let pairedHidCount = 0;
  try {
    const hid = (navigator as any)?.hid;
    webHidSupported = Boolean(hid && typeof hid.requestDevice === 'function');
    if (hid && typeof hid.getDevices === 'function') {
      const hids: any[] = (await hid.getDevices()) || [];
      pairedHidCount = hids.length;
    }
  } catch {
    // ignore
  }

  let swRegistrationsCount = 0;
  const swScriptUrls: string[] = [];
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      swRegistrationsCount = regs.length;
      for (const r of regs) {
        const url = r.active?.scriptURL || r.waiting?.scriptURL || r.installing?.scriptURL;
        if (url) swScriptUrls.push(url);
      }
    }
  } catch {
    // ignore
  }

  let hostBridgeUrl = 'http://127.0.0.1:8765';
  let hostBridgeOnline = false;
  let hostBridgeError: string | undefined;
  let hostBridgeLatencyMs: number | undefined;

  try {
    const rawCfg = typeof localStorage !== 'undefined' ? localStorage.getItem('powerstage_host_bridge_v1') : null;
    const cfg = rawCfg ? JSON.parse(rawCfg) : { url: hostBridgeUrl, token: '' };
    hostBridgeUrl = (cfg?.url || hostBridgeUrl).replace(/\/+$/, '');
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    try {
      const res = await fetch(`${hostBridgeUrl}/health`, {
        method: 'GET',
        cache: 'no-store',
        headers: { 'X-PowerStage-Token': String(cfg?.token || '') },
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        hostBridgeOnline = Boolean(data?.ok);
        hostBridgeLatencyMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
      } else if (res.status === 401) {
        hostBridgeError = 'HTTP 401 Token Mismatch (bridge is running, sync token)';
      } else {
        hostBridgeError = `HTTP ${res.status}`;
      }
    } catch (err: any) {
      hostBridgeError = err?.name === 'AbortError' ? 'Timed out (1.8s)' : err?.message || 'Unreachable';
    } finally {
      clearTimeout(timer);
    }
  } catch {
    hostBridgeError = 'Probe error';
  }

  let adbRsaKeyPresent = false;
  try {
    adbRsaKeyPresent = Boolean(typeof localStorage !== 'undefined' && localStorage.getItem('powerstage_adb_rsa2048_jwk_v1'));
  } catch {
    adbRsaKeyPresent = false;
  }

  let serverLogs: ServerErrorLogSummary[] = [];
  let serverLogsAuthStatus: 'ok' | 'unauthenticated' | 'forbidden' = 'ok';
  let geminiKeyConfigured = true;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    try {
      const headers = authHeadersProvider ? await authHeadersProvider() : {};
      const logRes = await fetch('/api/logs', {
        method: 'GET',
        cache: 'no-store',
        headers,
        signal: controller.signal,
      });
      if (logRes.ok) {
        const payload = await logRes.json().catch(() => ({}));
        if (Array.isArray(payload?.logs)) {
          serverLogs = payload.logs;
        }
        if (typeof payload?.geminiKeyConfigured === 'boolean') {
          geminiKeyConfigured = payload.geminiKeyConfigured;
        }
      } else if (logRes.status === 401) {
        serverLogsAuthStatus = 'unauthenticated';
      } else if (logRes.status === 403) {
        serverLogsAuthStatus = 'forbidden';
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Ignore if server logs route is temporarily unreachable
  }

  return {
    checkedAtIso,
    origin,
    isSecureContext,
    inIframe,
    webUsbSupported,
    pairedUsbCount: pairedUsbNames.length,
    pairedUsbNames,
    webSerialSupported,
    pairedSerialCount,
    webHidSupported,
    pairedHidCount,
    swRegistrationsCount,
    swScriptUrls,
    hostBridgeOnline,
    hostBridgeUrl,
    hostBridgeError,
    hostBridgeLatencyMs,
    adbRsaKeyPresent,
    serverLogsCount: serverLogs.length,
    serverLogs,
    serverLogsAuthStatus,
    geminiKeyConfigured,
  };
}
