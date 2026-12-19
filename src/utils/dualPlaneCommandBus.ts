/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * PowerStage Pro - Dual-Plane Direct Command Bus (Host Workstation + Connected Phone)
 * Routes single-line or chained macro commands directly across:
 *  - USB ADB (sharedWebUsbAdb)
 *  - USB Fastboot (sharedWebUsbFastboot)
 *  - Apple iOS usbmuxd / Lockdown (sharedAppleUsbmuxd)
 *  - WebSerial UART / AT / EDL (serialPortBridge)
 *  - Host Workstation OS (Localhost Bench Companion @ 127.0.0.1:8765)
 *  - App Internal Actions (app:*)
 */

import { sharedWebUsbAdb } from './webUsbAdbTransport';
import { sharedWebUsbFastboot } from './webUsbFastbootTransport';
import { sharedAppleUsbmuxd } from './appleUsbmuxdProtocol';
import { serialPortBridge } from './webSerialManager';
import { recordConnectionEvent } from './connectionHistory';
import { sharedHostWsClient } from './hostWebSocketClient';
import { sharedSwitchboardRoom } from './switchboardRoomClient';
import {
  dispatchNativeWebViewProtocol,
  isNativeWebViewAvailable,
} from './nativeWebViewBridge';
import {
  sanitizeAdbSerialToken,
  transportSelectionStore,
} from './transportSelection';
import { networkTransportClient } from './networkTransportClient';
import type { NetworkTransportProtocolId } from './networkTransportProtocols';
import { osiLayerClient } from './osiLayerClient';
import { generateHostBridgeNodeScript } from './hostBridgeTemplate';

export type CommandPlane =
  | 'auto'
  | 'both'
  | 'adb'
  | 'fastboot'
  | 'ios'
  | 'serial'
  | 'host'
  | 'powershell'
  | 'hotspot'
  | 'switchboard'
  | 'udp'
  | 'quic'
  | 'sctp'
  | 'dccp'
  | 'osi'
  | 'app';

export type ResolvedPlane = Exclude<CommandPlane, 'auto' | 'powershell'>;

export type ExecutionModeTag =
  | 'LIVE_USB_ADB'
  | 'LIVE_FASTBOOT'
  | 'LIVE_IOS_LOCKDOWN'
  | 'LIVE_SERIAL_COM'
  | 'LIVE_HOST_AGENT'
  | 'LIVE_HOTSPOT_TCP'
  | 'LIVE_SWITCHBOARD_WS'
  | 'LIVE_UDP_DATAGRAM'
  | 'LIVE_QUIC_STREAM'
  | 'LIVE_SCTP_ASSOCIATION'
  | 'LIVE_DCCP_DATAGRAM'
  | 'LIVE_OSI_STACK'
  | 'APP_ACTION'
  | 'ERROR';

export interface DualPlaneCommandResult {
  id: string;
  rawInput: string;
  plane: ResolvedPlane;
  command: string;
  modeTag: ExecutionModeTag;
  ok: boolean;
  output: string;
  durationMs: number;
  timestampIso: string;
}

export interface HostBridgeConfig {
  url: string;
  token: string;
}

export interface HostBridgeStatus {
  online: boolean;
  resolvedUrl?: string;
  autoPaired?: boolean;
  via?: 'ws' | 'http' | 'local_server' | 'switchboard_relay';
  hostname?: string;
  platform?: string;
  arch?: string;
  latencyMs?: number;
  error?: string;
}

export interface DualPlaneMacroStep {
  plane: ResolvedPlane;
  command: string;
  label: string;
}

export interface DualPlaneMacro {
  id: string;
  name: string;
  description: string;
  scopeLabel: string;
  steps: DualPlaneMacroStep[];
}

export const DEFAULT_HOST_BRIDGE_PORT = 8765;
export const DEFAULT_HOST_BRIDGE_URL = `http://127.0.0.1:${DEFAULT_HOST_BRIDGE_PORT}`;
const HOST_BRIDGE_STORAGE_KEY = 'powerstage_host_bridge_v1';
const HOST_BRIDGE_VERIFIED_KEY = 'powerstage_host_bridge_ever_verified_v1';

function isLoopbackHttpUrl(url: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url.trim());
}

function isRunningOnLocalhostPage(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export function markHostBridgeVerified(): void {
  try {
    localStorage.setItem(HOST_BRIDGE_VERIFIED_KEY, '1');
  } catch {
    // ignore storage failures
  }
}

export function shouldAllowSilentLocalBridgeProbe(baseUrl: string): boolean {
  if (sharedHostWsClient.isReady()) return true;
  if (isRunningOnLocalhostPage()) return true;
  // Non-loopback URLs (e.g., user-configured HTTPS Cloudflare tunnel) are explicitly user-provided
  if (!isLoopbackHttpUrl(baseUrl)) return true;
  try {
    return localStorage.getItem(HOST_BRIDGE_VERIFIED_KEY) === '1';
  } catch {
    return false;
  }
}

function generateDefaultBridgeToken(): string {
  try {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return 'pspro-local-bridge-token';
  }
}

export function normalizeHostBridgeUrl(rawUrl: string): string {
  let trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  // Collapse accidental double protocols such as "http://ws://127.0.0.1:8765"
  trimmed = trimmed.replace(/^https?:\/\/(wss?:\/\/)/i, '$1');
  // Convert ws:// or wss:// entries into http:// or https:// base URLs
  if (/^wss:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed.slice(6)}`;
  } else if (/^ws:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed.slice(5)}`;
  } else if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  return trimmed.replace(/\/(health|exec)\/?$/i, '').replace(/\/+$/, '');
}

export function loadHostBridgeConfig(): HostBridgeConfig {
  try {
    const raw = localStorage.getItem(HOST_BRIDGE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<HostBridgeConfig>;
      if (parsed.url && parsed.token) {
        return {
          url: normalizeHostBridgeUrl(parsed.url) || DEFAULT_HOST_BRIDGE_URL,
          token: parsed.token,
        };
      }
    }
  } catch {
    // ignore storage failures
  }
  const initial: HostBridgeConfig = {
    url: DEFAULT_HOST_BRIDGE_URL,
    token: generateDefaultBridgeToken(),
  };
  saveHostBridgeConfig(initial);
  return initial;
}

export function saveHostBridgeConfig(cfg: HostBridgeConfig): void {
  try {
    const sanitized = normalizeHostBridgeUrl(cfg.url) || cfg.url.replace(/\/+$/, '');
    localStorage.setItem(
      HOST_BRIDGE_STORAGE_KEY,
      JSON.stringify({
        url: sanitized,
        token: cfg.token.trim(),
      })
    );
    if (sanitized && !isLoopbackHttpUrl(sanitized)) {
      markHostBridgeVerified();
    }
  } catch {
    // ignore
  }
}

export interface PingHostBridgeOptions {
  silent?: boolean;
  force?: boolean;
  wsTimeoutMs?: number;
}

const HOST_PING_NEGATIVE_CACHE_TTL_MS = 10_000;
let inFlightHostPing: { key: string; promise: Promise<HostBridgeStatus> } | null = null;
const negativeHostPingCache = new Map<string, { status: HostBridgeStatus; expiresAt: number }>();

async function probeHealthEndpoint(
  baseUrl: string,
  token: string,
  timeoutMs = 2000,
  silent = false
): Promise<HostBridgeStatus> {
  const t0 = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const maybeRecord = (entry: Parameters<typeof recordConnectionEvent>[0]) => {
    if (!silent) {
      recordConnectionEvent(entry);
    }
  };

  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'X-PowerStage-Token': token.trim(),
      },
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text().catch(() => '');
    let data: Record<string, any> = {};
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, any>) : {};
    } catch {
      data = {};
    }

    if (res.status === 401) {
      // Autonomous Loopback Token Sync: probe /discover and claim loopback token via /pair
      try {
        const pairRes = await fetch(`${baseUrl}/pair`, {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'auto_sync_loopback' }),
          signal: controller.signal,
        });
        if (pairRes.ok) {
          const pairData = (await pairRes.json().catch(() => ({}))) as Record<string, any>;
          if (pairData?.ok && typeof pairData.token === 'string' && pairData.token.trim()) {
            const nextCfg: HostBridgeConfig = {
              url: baseUrl,
              token: pairData.token.trim(),
            };
            saveHostBridgeConfig(nextCfg);
            return {
              online: true,
              resolvedUrl: baseUrl,
              autoPaired: true,
              via: 'http',
              hostname: pairData.hostname,
              platform: pairData.platform,
              arch: pairData.arch,
              latencyMs: Math.max(1, Math.round(performance.now() - t0)),
            };
          }
        }
      } catch {
        // Fall through to standard 401 guidance if bridge requires manual LAN pairing
      }

      const errMsg =
        'Token mismatch (HTTP 401). Run `node powerstage-host-bridge.mjs` or use the matching POWERSTAGE_BRIDGE_TOKEN.';
      maybeRecord({
        plane: 'host_bridge',
        action: 'Host Bridge Health Probe',
        outcome: 'blocked',
        target: baseUrl,
        errorName: 'HTTP 401',
        message: errMsg,
        fixCommand: `POWERSTAGE_BRIDGE_TOKEN="${token}" node powerstage-host-bridge.mjs`,
      });
      return {
        online: false,
        error: errMsg,
      };
    }
    if (!res.ok) {
      const errMsg = data?.error || `HTTP ${res.status} from ${baseUrl}/health`;
      maybeRecord({
        plane: 'host_bridge',
        action: 'Host Bridge Health Probe',
        target: baseUrl,
        errorName: `HTTP ${res.status}`,
        message: errMsg,
      });
      return {
        online: false,
        error: errMsg,
      };
    }
    if (!contentType.includes('application/json') || data?.ok !== true) {
      const errMsg = `Endpoint ${baseUrl}/health responded with unexpected payload (not powerstage-host-bridge.mjs). Verify port 8765.`;
      maybeRecord({
        plane: 'host_bridge',
        action: 'Host Bridge Health Probe',
        target: baseUrl,
        errorName: 'UnexpectedPayload',
        message: errMsg,
      });
      return {
        online: false,
        error: errMsg,
      };
    }
    return {
      online: true,
      resolvedUrl: baseUrl,
      via: 'http',
      hostname: data.hostname,
      platform: data.platform,
      arch: data.arch,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const errMsg = `Connection timed out (${(timeoutMs / 1000).toFixed(1)}s) waiting for ${baseUrl}/health.`;
      maybeRecord({
        plane: 'host_bridge',
        action: 'Host Bridge Health Probe',
        target: baseUrl,
        errorName: 'TimeoutError',
        message: errMsg,
      });
      return {
        online: false,
        error: errMsg,
      };
    }
    const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const isHttpPlain = /^http:\/\//i.test(baseUrl);
    const isHttpLoopback = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl);
    if (isHttpsPage && isHttpLoopback) {
      const errMsg =
        `Unable to reach ${baseUrl}/health from HTTPS preview. Make sure node powerstage-host-bridge.mjs is running in Termux/terminal on this device and allow Local Network access if Chrome prompts (or use Cloudflare HTTPS tunnel).`;
      maybeRecord({
        plane: 'host_bridge',
        action: 'Host Bridge Health Probe',
        target: baseUrl,
        errorName: err?.name || 'NetworkError',
        message: errMsg,
      });
      return {
        online: false,
        error: errMsg,
      };
    }
    if (isHttpsPage && isHttpPlain) {
      const errMsg =
        `Chrome/Safari blocks plain HTTP (${baseUrl}) from an HTTPS page (Mixed Content). Run "Copy Launch Cmd" (Switchboard WSS tunnel) on that machine, or run "cloudflared tunnel --url http://127.0.0.1:8765" and paste the https://*.trycloudflare.com URL.`;
      maybeRecord({
        plane: 'host_bridge',
        action: 'Host Bridge Health Probe',
        target: baseUrl,
        errorName: err?.name || 'MixedContentBlocked',
        message: errMsg,
      });
      return {
        online: false,
        error: errMsg,
      };
    }
    const errMsg = err?.message || `Host companion offline at ${baseUrl}.`;
    maybeRecord({
      plane: 'host_bridge',
      action: 'Host Bridge Health Probe',
      target: baseUrl,
      errorName: err?.name || 'NetworkError',
      message: errMsg,
    });
    return {
      online: false,
      error: errMsg,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeLocalDevServerBridge(timeoutMs = 1000): Promise<HostBridgeStatus | null> {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname.toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch('/api/host-bridge/local/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!data?.ok) return null;
    return {
      online: true,
      resolvedUrl: `${window.location.origin}/api/host-bridge/local`,
      via: 'local_server',
      hostname: data.hostname,
      platform: data.platform,
      arch: data.arch,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildHostCandidateUrls(primaryUrl: string): string[] {
  const candidates = [
    primaryUrl,
    'http://127.0.0.1:8765',
    'http://localhost:8765',
    'http://127.0.0.1:8766',
    'http://localhost:8766',
    'http://127.0.0.1:8767',
  ];
  if (primaryUrl.includes('://127.0.0.1')) {
    candidates.splice(1, 0, primaryUrl.replace('://127.0.0.1', '://localhost'));
  } else if (primaryUrl.includes('://localhost')) {
    candidates.splice(1, 0, primaryUrl.replace('://localhost', '://127.0.0.1'));
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

export async function autoConnectLocalBridge(
  cfg?: HostBridgeConfig,
  options: PingHostBridgeOptions = {}
): Promise<HostBridgeStatus> {
  const activeCfg = cfg || loadHostBridgeConfig();
  const baseUrl = normalizeHostBridgeUrl(activeCfg.url || '') || DEFAULT_HOST_BRIDGE_URL;
  const token = (activeCfg.token || '').trim();
  const silent = options.silent ?? true;
  const force = Boolean(options.force);

  if (sharedHostWsClient.isReady()) {
    const snap = sharedHostWsClient.getSnapshot();
    return {
      online: true,
      resolvedUrl: snap.wsUrl,
      via: snap.transportMode === 'wss_switchboard_relay' ? 'switchboard_relay' : 'ws',
      hostname: snap.hostname,
      platform: snap.platform,
      arch: snap.arch,
      latencyMs: snap.latencyMs ?? 1,
    };
  }

  // On hosted HTTPS previews where no local Host Companion Bridge has ever been verified,
  // skip speculative loopback WebSocket/HTTP probes during silent background checks so the
  // browser console stays clean of ERR_CONNECTION_REFUSED noise until the user explicitly connects.
  if (silent && !force && !shouldAllowSilentLocalBridgeProbe(baseUrl)) {
    return {
      online: false,
      error: `Host Companion Bridge idle (${baseUrl}). Click Connect or Scan to probe.`,
    };
  }

  // Try WebSocket / Switchboard relay on configured endpoint first
  const wsTimeout = options.wsTimeoutMs ?? (silent ? 1100 : 2000);
  const wsProbe = await sharedHostWsClient.connect(baseUrl, token, wsTimeout);
  if (wsProbe.connected && wsProbe.authenticated) {
    markHostBridgeVerified();
    return {
      online: true,
      resolvedUrl: baseUrl,
      via: wsProbe.transportMode === 'wss_switchboard_relay' ? 'switchboard_relay' : 'ws',
      hostname: wsProbe.hostname,
      platform: wsProbe.platform,
      arch: wsProbe.arch,
      latencyMs: wsProbe.latencyMs ?? 1,
    };
  }

  // Concurrently scan standard loopback aliases & fallback ports, preferring fastest live bridge
  const candidates = buildHostCandidateUrls(baseUrl);
  const checks = await Promise.all(
    candidates.map((url) => probeHealthEndpoint(url, token, silent ? 1100 : 1800, true))
  );
  const winnerIdx = checks.findIndex((c) => c.online);
  if (winnerIdx >= 0) {
    const winner = checks[winnerIdx];
    const resolvedUrl = winner.resolvedUrl || candidates[winnerIdx];
    const latestCfg = loadHostBridgeConfig();
    if (latestCfg.url !== resolvedUrl) {
      saveHostBridgeConfig({ url: resolvedUrl, token: latestCfg.token });
    }
    markHostBridgeVerified();
    // Upgrade cleanly to live WebSocket RPC now that token + URL are verified
    await sharedHostWsClient.connect(resolvedUrl, latestCfg.token, 1600).catch(() => null);
    return {
      ...winner,
      resolvedUrl,
      via: sharedHostWsClient.isReady() ? 'ws' : 'http',
    };
  }

  // If browser runs on local http://localhost:3000 or 127.0.0.1:3000, use same-origin local adapter
  const localAdapter = await probeLocalDevServerBridge(900);
  if (localAdapter?.online) {
    markHostBridgeVerified();
    return localAdapter;
  }

  return checks[0] || {
    online: false,
    error: wsProbe.error || `No Host Bridge found at ${baseUrl}.`,
  };
}

export async function pingHostBridge(
  cfg: HostBridgeConfig,
  options: PingHostBridgeOptions = {}
): Promise<HostBridgeStatus> {
  if (sharedHostWsClient.isReady()) {
    const snap = sharedHostWsClient.getSnapshot();
    return {
      online: true,
      resolvedUrl: snap.wsUrl,
      via: snap.transportMode === 'wss_switchboard_relay' ? 'switchboard_relay' : 'ws',
      hostname: snap.hostname,
      platform: snap.platform,
      arch: snap.arch,
      latencyMs: snap.latencyMs ?? 1,
    };
  }

  const silent = Boolean(options.silent);
  const force = Boolean(options.force);
  const baseUrl = normalizeHostBridgeUrl(cfg.url || '');
  if (!baseUrl) {
    return {
      online: false,
      error: 'Host bridge URL is empty. Enter http://127.0.0.1:8765.',
    };
  }

  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        online: false,
        error: 'Host bridge URL must use http:// or https://.',
      };
    }
  } catch {
    return {
      online: false,
      error: `Invalid host bridge URL "${cfg.url}". Example: http://127.0.0.1:8765`,
    };
  }

  const token = (cfg.token || '').trim();
  const cacheKey = `${baseUrl}|${token}`;

  if (silent && !force) {
    if (!shouldAllowSilentLocalBridgeProbe(baseUrl)) {
      return {
        online: false,
        error: `Host Companion Bridge idle (${baseUrl}). Click Connect or Scan to probe.`,
      };
    }
    const cached = negativeHostPingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.status;
    }
  }

  if (inFlightHostPing && inFlightHostPing.key === cacheKey && !force) {
    return inFlightHostPing.promise;
  }

  const runProbe = async (): Promise<HostBridgeStatus> => {
    const autoRes = await autoConnectLocalBridge({ url: baseUrl, token }, { ...options, silent });
    if (autoRes.online) {
      negativeHostPingCache.delete(cacheKey);
      return autoRes;
    }

    if (!silent) {
      await probeHealthEndpoint(baseUrl, token, 1800, false);
    }

    const result: HostBridgeStatus = autoRes;
    negativeHostPingCache.set(cacheKey, {
      status: result,
      expiresAt: Date.now() + HOST_PING_NEGATIVE_CACHE_TTL_MS,
    });
    return result;
  };

  const promise = runProbe();
  inFlightHostPing = { key: cacheKey, promise };
  try {
    return await promise;
  } finally {
    if (inFlightHostPing?.promise === promise) {
      inFlightHostPing = null;
    }
  }
}

export async function executeHostBridgeCommand(
  cfg: HostBridgeConfig,
  command: string
): Promise<{ ok: boolean; exitCode: number; stdout: string; stderr: string; error?: string }> {
  if (sharedHostWsClient.isReady()) {
    const wsRes = await sharedHostWsClient.execHostCommand(command);
    return {
      ok: wsRes.ok,
      exitCode: wsRes.exitCode,
      stdout: wsRes.stdout,
      stderr: wsRes.stderr,
      error: wsRes.error,
    };
  }

  const baseUrl = normalizeHostBridgeUrl(cfg.url || '') || DEFAULT_HOST_BRIDGE_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${baseUrl}/exec`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PowerStage-Token': cfg.token,
      },
      body: JSON.stringify({ command }),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errMsg = data?.stderr || data?.error || `HTTP ${res.status}`;
      recordConnectionEvent({
        plane: 'host_bridge',
        action: `Host Exec: ${command.slice(0, 48)}`,
        target: baseUrl,
        errorName: `HTTP ${res.status}`,
        message: errMsg,
      });
      return {
        ok: false,
        exitCode: typeof data?.exitCode === 'number' ? data.exitCode : 1,
        stdout: data?.stdout || '',
        stderr: errMsg,
        error: data?.error || `HTTP ${res.status}`,
      };
    }

    return {
      ok: data.exitCode === 0,
      exitCode: typeof data.exitCode === 'number' ? data.exitCode : 0,
      stdout: data.stdout || '',
      stderr: data.stderr || '',
    };
  } catch (err: any) {
    const rawMsg = String(err?.message || '');
    const isNetworkOffline = /failed to fetch|networkerror|load failed|err_connection_refused/i.test(rawMsg);
    const errMsg =
      err?.name === 'AbortError'
        ? 'Host execution timed out (15s)'
        : isNetworkOffline
          ? `Workstation Host Bridge (${baseUrl}) is offline on this device. Start powerstage-host-bridge on Windows/Termux or switch Quick Shell to ADB Shell.`
          : rawMsg || 'Host bridge unreachable';
    recordConnectionEvent({
      plane: 'host_bridge',
      action: `Host Exec: ${command.slice(0, 48)}`,
      target: baseUrl,
      errorName: err?.name || 'NetworkError',
      message: errMsg,
    });
    return {
      ok: false,
      exitCode: -1,
      stdout: '',
      stderr: '',
      error: errMsg,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function encodePowerShellUtf16LeBase64(script: string): string {
  const bytes = new Uint8Array(script.length * 2);
  for (let i = 0; i < script.length; i++) {
    const code = script.charCodeAt(i);
    bytes[i * 2] = code & 0xff;
    bytes[i * 2 + 1] = (code >> 8) & 0xff;
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function formatPowerShellHostInvocation(rawScript: string): string {
  const trimmed = rawScript.trim();
  if (!trimmed) return '';
  if (/^(powershell(?:\.exe)?|pwsh(?:\.exe)?)\b/i.test(trimmed)) {
    return trimmed;
  }
  return `powershell -NoProfile -NonInteractive -EncodedCommand ${encodePowerShellUtf16LeBase64(trimmed)}`;
}

export function resolveCommandInput(
  rawInput: string,
  preferredPlane: CommandPlane = 'auto'
): { plane: ResolvedPlane; command: string } {
  const trimmed = rawInput.trim();

  // Explicit prefix routing: "plane: command"
  const osiLayerPrefix = trimmed.match(/^l([1-7])\s*:\s*(.*)$/i);
  if (osiLayerPrefix) {
    const rest = osiLayerPrefix[2].trim();
    return {
      plane: 'osi',
      command: rest ? `layer:${osiLayerPrefix[1]} ${rest}` : `layer:${osiLayerPrefix[1]}`,
    };
  }

  const prefixMatch = trimmed.match(/^(both|all|adb|shell|fastboot|fb|ios|lockdown|serial|at|host|pc|ps|pwsh|powershell|hotspot|hs|switchboard|room|udp|quic|h3|sctp|dccp|osi|app)\s*:\s*(.*)$/i);
  if (prefixMatch) {
    const rawPrefix = prefixMatch[1].toLowerCase();
    const rest = prefixMatch[2].trim();
    if (rawPrefix === 'both' || rawPrefix === 'all') return { plane: 'both', command: rest };
    if (rawPrefix === 'adb' || rawPrefix === 'shell') return { plane: 'adb', command: rest };
    if (rawPrefix === 'fastboot' || rawPrefix === 'fb') return { plane: 'fastboot', command: rest };
    if (rawPrefix === 'ios' || rawPrefix === 'lockdown') return { plane: 'ios', command: rest };
    if (rawPrefix === 'serial') return { plane: 'serial', command: rest };
    if (rawPrefix === 'at') return { plane: 'serial', command: trimmed };
    if (rawPrefix === 'ps' || rawPrefix === 'pwsh' || rawPrefix === 'powershell') {
      return { plane: 'host', command: rest ? formatPowerShellHostInvocation(rest) : '' };
    }
    if (rawPrefix === 'host' || rawPrefix === 'pc') return { plane: 'host', command: rest };
    if (rawPrefix === 'hotspot' || rawPrefix === 'hs') return { plane: 'hotspot', command: rest };
    if (rawPrefix === 'switchboard' || rawPrefix === 'room') return { plane: 'switchboard', command: rest };
    if (rawPrefix === 'udp') return { plane: 'udp', command: rest || 'ping' };
    if (rawPrefix === 'quic' || rawPrefix === 'h3') return { plane: 'quic', command: rest || 'probe' };
    if (rawPrefix === 'sctp') return { plane: 'sctp', command: rest || 'ping' };
    if (rawPrefix === 'dccp') return { plane: 'dccp', command: rest || 'ping' };
    if (rawPrefix === 'osi') return { plane: 'osi', command: rest || 'inspect' };
    if (rawPrefix === 'app') return { plane: 'app', command: rest };
  }

  if (preferredPlane !== 'auto') {
    if (preferredPlane === 'powershell') {
      return {
        plane: 'host',
        command: trimmed ? formatPowerShellHostInvocation(trimmed) : '',
      };
    }
    return { plane: preferredPlane, command: trimmed };
  }

  // Heuristic routing when mode === 'auto'
  const lower = trimmed.toLowerCase();
  if (/^at(\+|i|$)/i.test(trimmed)) {
    return { plane: 'serial', command: trimmed };
  }
  if (lower.startsWith('fastboot ') || lower.startsWith('getvar:') || lower === 'reboot-bootloader' || lower === 'continue') {
    return { plane: 'fastboot', command: lower.startsWith('fastboot ') ? trimmed.slice(9).trim() : trimmed };
  }
  if (
    lower.startsWith('idevice') ||
    lower.startsWith('sudo ') ||
    lower.startsWith('adb kill-server') ||
    lower.startsWith('adb devices') ||
    lower.startsWith('rm ') ||
    lower.startsWith('powershell') ||
    lower.startsWith('stop-service') ||
    lower.startsWith('restart-service') ||
    lower.startsWith('systemctl ')
  ) {
    return { plane: 'host', command: trimmed };
  }
  if (lower.startsWith('adb shell ')) {
    return { plane: 'adb', command: trimmed.slice(10).trim() };
  }
  if (
    lower.includes('unpair') ||
    lower.includes('wifi-sync') ||
    lower.includes('lockdown') ||
    lower === 'getvalue' ||
    lower === 'deactivate'
  ) {
    return { plane: 'ios', command: trimmed };
  }

  return { plane: 'adb', command: trimmed };
}

export async function dispatchDualPlaneCommand(
  rawInput: string,
  options?: {
    preferredPlane?: CommandPlane;
    hostConfig?: HostBridgeConfig;
    hotspotTarget?: { ip: string; port: number };
    onAppAction?: (actionCommand: string) => { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
  }
): Promise<DualPlaneCommandResult> {
  const t0 = performance.now();
  const { plane, command } = resolveCommandInput(rawInput, options?.preferredPlane || 'auto');
  const id = `cmd_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
  const hostCfg = options?.hostConfig || loadHostBridgeConfig();

  const finish = (
    modeTag: ExecutionModeTag,
    ok: boolean,
    output: string
  ): DualPlaneCommandResult => ({
    id,
    rawInput,
    plane,
    command,
    modeTag,
    ok,
    output,
    durationMs: Math.max(1, Math.round(performance.now() - t0)),
    timestampIso: new Date().toISOString(),
  });

  if (!command) {
    return finish('ERROR', false, 'Empty command.');
  }

  // 0. DUAL-DEVICE / BOTH PLANES (HOST WORKSTATION + CONNECTED PHONE(S))
  if (plane === 'both') {
    const hostPromise = dispatchDualPlaneCommand(command, {
      ...options,
      preferredPlane: 'host',
    });

    const phoneTargets: ResolvedPlane[] = [];
    if (
      sharedWebUsbAdb.isConnected() ||
      sharedHostWsClient.isReady() ||
      isNativeWebViewAvailable()
    ) {
      phoneTargets.push('adb');
    }
    if (sharedWebUsbFastboot.isConnected()) phoneTargets.push('fastboot');
    if (sharedAppleUsbmuxd.isConnected()) phoneTargets.push('ios');
    if (serialPortBridge.isConnected()) phoneTargets.push('serial');

    // If no physical phone transport is currently claimed, infer best phone plane from command
    if (phoneTargets.length === 0) {
      const inferred = resolveCommandInput(command, 'auto').plane;
      phoneTargets.push(
        inferred === 'host' ||
          inferred === 'app' ||
          inferred === 'both' ||
          inferred === 'hotspot' ||
          inferred === 'switchboard' ||
          inferred === 'udp' ||
          inferred === 'quic' ||
          inferred === 'sctp' ||
          inferred === 'dccp'
          ? 'adb'
          : inferred
      );
    }

    const [hostRes, ...phoneResults] = await Promise.all([
      hostPromise,
      ...phoneTargets.map((targetPlane) =>
        dispatchDualPlaneCommand(command, {
          ...options,
          preferredPlane: targetPlane,
        })
      ),
    ]);

    const blocks = [
      `[HOST (${hostRes.modeTag})] ${hostRes.output}`,
      ...phoneResults.map(
        (pr) => `[PHONE:${pr.plane.toUpperCase()} (${pr.modeTag})] ${pr.output}`
      ),
    ];

    const anyLiveOk =
      (hostRes.ok && hostRes.modeTag === 'LIVE_HOST_AGENT') ||
      phoneResults.some((pr) => pr.ok);

    return finish(
      hostRes.modeTag === 'LIVE_HOST_AGENT'
        ? 'LIVE_HOST_AGENT'
        : phoneResults[0]?.modeTag || 'ERROR',
      anyLiveOk,
      blocks.join('\n\n')
    );
  }

  // 1. APP INTERNAL ACTION PLANE
  if (plane === 'app') {
    if (!options?.onAppAction) {
      return finish('ERROR', false, 'No app action handler bound for app: command.');
    }
    const res = await options.onAppAction(command);
    return finish(res.ok ? 'APP_ACTION' : 'ERROR', res.ok, res.message);
  }

  // 2. HOST WORKSTATION PLANE
  if (plane === 'host') {
    const hostRes = await executeHostBridgeCommand(hostCfg, command);
    if (hostRes.error && hostRes.exitCode === -1) {
      return finish(
        'ERROR',
        false,
        `Host Companion Offline (${hostCfg.url}): ${hostRes.error}\nStart powerstage-host-bridge.mjs on your workstation to execute host commands.`
      );
    }
    const combined = [hostRes.stdout.trim(), hostRes.stderr.trim()].filter(Boolean).join('\n');
    return finish(
      'LIVE_HOST_AGENT',
      hostRes.ok,
      combined || `[Host exit code ${hostRes.exitCode}]`
    );
  }

  // 3. ANDROID ADB PLANE (Universal failover across WebUSB, Native WebView, WebSocket/HTTP Host Bridge, Switchboard WSS, Hotspot TCP)
  if (plane === 'adb') {
    const sel = transportSelectionStore.getSnapshot();
    const cleanSerial = sanitizeAdbSerialToken(sel.targetSerial);
    const serialTarget =
      cleanSerial && cleanSerial !== 'self-webview' && cleanSerial !== 'webusb-adb'
        ? cleanSerial
        : undefined;

    const matchedTarget = sel.availableTargets.find((t) => t.serial === sel.targetSerial);
    type BusAdbLane = 'native_webview' | 'host_bridge' | 'webusb_adb' | 'switchboard_wss' | 'hotspot_tcp';
    const baseOrder: BusAdbLane[] = [
      'native_webview',
      'host_bridge',
      'webusb_adb',
      'switchboard_wss',
      'hotspot_tcp',
    ];
    const order: BusAdbLane[] =
      sel.preferredTransport !== 'auto'
        ? [sel.preferredTransport, ...baseOrder.filter((x) => x !== sel.preferredTransport)]
        : matchedTarget
          ? [matchedTarget.transport, ...baseOrder.filter((x) => x !== matchedTarget.transport)]
          : baseOrder;

    let firstFailure: { modeTag: DualPlaneCommandResult['modeTag']; output: string } | null = null;

    for (const ch of order) {
      if (ch === 'webusb_adb' && sharedWebUsbAdb.isConnected()) {
        try {
          const out = await sharedWebUsbAdb.shell(command);
          return finish('LIVE_USB_ADB', true, out || '[ADB shell completed with empty stdout]');
        } catch (err: any) {
          if (!firstFailure) firstFailure = { modeTag: 'ERROR', output: err?.message || 'USB ADB shell transfer error.' };
          continue;
        }
      }
      if (ch === 'native_webview' && isNativeWebViewAvailable()) {
        const nativeRes = dispatchNativeWebViewProtocol('exec_adb_shell', {
          command: command.replace(/^adb\s+shell\s+/i, '').trim(),
        });
        const out = [nativeRes.stdout.trim(), nativeRes.stderr.trim(), nativeRes.error]
          .filter(Boolean)
          .join('\n');
        if (nativeRes.ok) {
          return finish('LIVE_HOST_AGENT', true, out || `[Native WebView exit code ${nativeRes.exitCode}]`);
        }
        if (!firstFailure) firstFailure = { modeTag: 'ERROR', output: out || `[Native WebView exit code ${nativeRes.exitCode}]` };
        continue;
      }
      if (ch === 'host_bridge') {
        if (sharedHostWsClient.isReady()) {
          const wsRes = await sharedHostWsClient.execAdbShell(command, serialTarget);
          const out = [wsRes.stdout.trim(), wsRes.stderr.trim(), wsRes.error].filter(Boolean).join('\n');
          if (wsRes.ok) {
            return finish('LIVE_HOST_AGENT', true, out || `[Loopback Bridge exit code ${wsRes.exitCode}]`);
          }
          if (!firstFailure) firstFailure = { modeTag: 'ERROR', output: out || `[Loopback Bridge exit code ${wsRes.exitCode}]` };
          continue;
        }
        const hostStatus = await pingHostBridge(hostCfg, { silent: true });
        if (hostStatus.online) {
          const escaped = command.replace(/"/g, '\\"');
          const serialFlag = serialTarget ? `-s ${serialTarget} ` : '';
          const httpRes = await executeHostBridgeCommand(hostCfg, `adb ${serialFlag}shell "${escaped}"`);
          const out = [httpRes.stdout.trim(), httpRes.stderr.trim(), httpRes.error].filter(Boolean).join('\n');
          if (httpRes.ok) {
            return finish('LIVE_HOST_AGENT', true, out || `[Host Bridge exit code ${httpRes.exitCode}]`);
          }
          if (!firstFailure) firstFailure = { modeTag: 'ERROR', output: out || `[Host Bridge exit code ${httpRes.exitCode}]` };
          continue;
        }
      }
      if (ch === 'switchboard_wss') {
        const room = sharedSwitchboardRoom.getSnapshot();
        const peer = room.connected ? room.peers.find((p) => p.peerId !== room.selfPeerId) : undefined;
        if (peer) {
          const sbRes = await sharedSwitchboardRoom.sendDirective(
            'EXEC_ADB_SHELL',
            { command: command.replace(/^adb\s+shell\s+/i, '').trim() },
            peer.peerId
          );
          if (sbRes.ok) {
            return finish('LIVE_HOST_AGENT', true, sbRes.output || '[Switchboard WSS ADB OK]');
          }
          if (!firstFailure) firstFailure = { modeTag: 'ERROR', output: sbRes.output || 'Switchboard ADB failed.' };
          continue;
        }
      }
      if (ch === 'hotspot_tcp' && sharedHostWsClient.isReady()) {
        try {
          const rawHs = localStorage.getItem('powerstage_hotspot_control_cfg_v1');
          const hs = rawHs ? JSON.parse(rawHs) : null;
          if (hs?.enabled) {
            const hsRes = await sharedHostWsClient.sendHotspotTcpCommand(
              String(hs.targetGatewayIp || '192.168.43.1'),
              Number(hs.targetGatewayPort || 9877),
              { type: 'adb_shell', command: command.replace(/^adb\s+shell\s+/i, '').trim() }
            );
            const hsOut =
              hsRes.stdout ||
              (hsRes.responseJson ? JSON.stringify(hsRes.responseJson) : '') ||
              hsRes.stderr ||
              '';
            if (hsRes.ok) {
              return finish('LIVE_HOST_AGENT', true, hsOut || '[Hotspot TCP ADB OK]');
            }
            if (!firstFailure) firstFailure = { modeTag: 'ERROR', output: hsRes.error || hsOut || 'Hotspot TCP failed.' };
          }
        } catch {
          // ignore hotspot probe failure
        }
      }
    }

    if (firstFailure) {
      return finish(firstFailure.modeTag, false, firstFailure.output);
    }

    return finish(
      'ERROR',
      false,
      `[USB / Loopback ADB Required] Open inside PowerStage Companion WebView, run the local WebSocket Host Bridge on 127.0.0.1:8765 (--self-adb), plug in WebUSB ADB, or connect a Switchboard / Hotspot peer.`
    );
  }

  // 4. FASTBOOT PLANE (WebUSB Fastboot -> Native WebView -> Host Bridge -> Switchboard WSS)
  if (plane === 'fastboot') {
    const cleanFb = command.replace(/^fastboot\s+/i, '').trim();
    if (sharedWebUsbFastboot.isConnected()) {
      try {
        const res = await sharedWebUsbFastboot.command(cleanFb);
        const lines = [...res.infoMessages, `${res.status}${res.payload ? `: ${res.payload}` : ''}`].filter(Boolean);
        if (res.status !== 'FAIL') {
          return finish('LIVE_FASTBOOT', true, lines.join('\n'));
        }
      } catch {
        // Fall through to Host Bridge / WebView
      }
    }
    if (isNativeWebViewAvailable()) {
      const nativeFb = dispatchNativeWebViewProtocol('exec_raw_fastboot', { fastbootArgs: cleanFb });
      if (nativeFb.ok) {
        return finish('LIVE_FASTBOOT', true, nativeFb.stdout || '[Native WebView Fastboot OK]');
      }
    }
    if (sharedHostWsClient.isReady()) {
      const wsFb = await sharedHostWsClient.execHostCommand(`fastboot ${cleanFb}`);
      const out = [wsFb.stdout?.trim(), wsFb.stderr?.trim(), wsFb.error].filter(Boolean).join('\n');
      return finish('LIVE_FASTBOOT', wsFb.ok, out || '[Host Bridge Fastboot completed]');
    }
    const fbHostStatus = await pingHostBridge(hostCfg, { silent: true });
    if (fbHostStatus.online) {
      const httpFb = await executeHostBridgeCommand(hostCfg, `fastboot ${cleanFb}`);
      const out = [httpFb.stdout?.trim(), httpFb.stderr?.trim(), httpFb.error].filter(Boolean).join('\n');
      return finish('LIVE_FASTBOOT', httpFb.ok, out || `[Host Fastboot exit ${httpFb.exitCode}]`);
    }
    const room = sharedSwitchboardRoom.getSnapshot();
    const peer = room.connected ? room.peers.find((p) => p.peerId !== room.selfPeerId) : undefined;
    if (peer) {
      const sbFb = await sharedSwitchboardRoom.sendDirective('EXEC_FASTBOOT', { command: cleanFb }, peer.peerId);
      return finish('LIVE_FASTBOOT', sbFb.ok, sbFb.output || '[Switchboard Fastboot]');
    }
    return finish(
      'ERROR',
      false,
      `[Fastboot Transport Offline] Attach a handset in Fastboot mode, run Host Bridge (:8765), or connect On-Device WebView / Switchboard agent for: fastboot ${cleanFb}.`
    );
  }

  // 5. APPLE IOS USBMUXD / LOCKDOWN PLANE
  if (plane === 'ios') {
    const lower = command.toLowerCase();
    const isConnected = sharedAppleUsbmuxd.isConnected();

    if (isConnected) {
      try {
        if (lower.startsWith('getvalue') || lower === 'info') {
          const rec = await sharedAppleUsbmuxd.queryLockdownAllValues();
          return finish('LIVE_IOS_LOCKDOWN', true, JSON.stringify(rec, null, 2));
        }
        if (lower.startsWith('unpair')) {
          const arg = command.split(/\s+/)[1] || '8C4B91E0-4A2F-4E9B-B712-9A0123456789';
          const out = await sharedAppleUsbmuxd.unpairLockdownHost(arg);
          return finish('LIVE_IOS_LOCKDOWN', true, out || `Unpair dispatched for HostID ${arg}`);
        }
        if (lower.includes('wifi') || lower.includes('unsync')) {
          const out = await sharedAppleUsbmuxd.disableItunesWifiSync();
          return finish('LIVE_IOS_LOCKDOWN', true, out || 'EnableWifiSync=false dispatched');
        }
        if (lower.includes('clear-pairing') || lower.includes('clear_pairing')) {
          const res = await sharedAppleUsbmuxd.clearLockdownPairingRecords(
            '00008130-001654320E80001C',
            '8C4B91E0-4A2F-4E9B-B712-9A0123456789',
            { purgeWildcardHosts: true, purgeItunesPrefs: true, disableWifiSync: true }
          );
          return finish(
            'LIVE_IOS_LOCKDOWN',
            true,
            `Cleared pairing records:\n${res.deletedPaths.join('\n')}`
          );
        }
        if (lower === 'deactivate') {
          const out = await sharedAppleUsbmuxd.deactivateLockdownRecord();
          return finish('LIVE_IOS_LOCKDOWN', true, out || 'Lockdown Deactivate dispatched');
        }
        if (lower.includes('backup')) {
          await sharedAppleUsbmuxd.startMobileBackup2Stream();
          return finish('LIVE_IOS_LOCKDOWN', true, 'com.apple.mobilebackup2 service stream started.');
        }
        const rec = await sharedAppleUsbmuxd.queryLockdownAllValues();
        return finish('LIVE_IOS_LOCKDOWN', true, `Lockdown alive for ${rec.productType} (${rec.udid})`);
      } catch (err: any) {
        return finish('ERROR', false, err?.message || 'iOS Lockdown transport command failed.');
      }
    }

    return finish(
      'ERROR',
      false,
      `[Apple iOS usbmuxd Required] Pair an iPhone/iPad over WebUSB (VID 0x05AC) for live Lockdown I/O.`
    );
  }

  // 6. WEBSERIAL UART / AT MODEM PLANE
  if (plane === 'serial') {
    if (serialPortBridge.isConnected()) {
      const payload = command.endsWith('\r\n') ? command : `${command}\r\n`;
      const ok = await serialPortBridge.write(payload);
      return finish(
        ok ? 'LIVE_SERIAL_COM' : 'ERROR',
        ok,
        ok ? `Transmitted UART frame (${payload.trim()}) @ ${serialPortBridge.getBaudRate()} bps.` : 'Failed to write to open COM port.'
      );
    }
    return finish(
      'ERROR',
      false,
      `[WebSerial COM Required] Open a physical COM/UART port in Serial Bridge before transmitting "${command}".`
    );
  }

  // 7. HOTSPOT CONTROL TCP PLANE (port 9877 on hotspot network)
  if (plane === 'hotspot') {
    if (!sharedHostWsClient.isReady()) {
      return finish(
        'ERROR',
        false,
        'Hotspot TCP routing requires an active Host Bridge WebSocket connection (Local or WSS Switchboard Tunnel) so TCP packets can reach 192.168.43.1:9877.'
      );
    }
    let targetIp = options?.hotspotTarget?.ip || '192.168.43.1';
    let targetPort = options?.hotspotTarget?.port || 9877;
    let bodyCmd = command.trim();
    const addrMatch = bodyCmd.match(/^((?:\d{1,3}\.){3}\d{1,3})(?::(\d{2,5}))?\s+(.+)$/);
    if (addrMatch) {
      targetIp = addrMatch[1];
      if (addrMatch[2]) targetPort = Number(addrMatch[2]) || 9877;
      bodyCmd = addrMatch[3].trim();
    }
    const lowerCmd = bodyCmd.toLowerCase();
    const payload: Record<string, unknown> =
      lowerCmd === 'ping' || lowerCmd === 'status'
        ? { type: 'ping' }
        : lowerCmd.startsWith('trigger ')
        ? { type: 'provision_trigger', trigger: bodyCmd.slice(8).trim() }
        : { type: 'adb_shell', command: bodyCmd };

    const res = await sharedHostWsClient.sendHotspotTcpCommand(targetIp, targetPort, payload);
    const out = [res.stdout.trim(), res.stderr.trim(), res.error].filter(Boolean).join('\n');
    return finish(
      res.ok ? 'LIVE_HOTSPOT_TCP' : 'ERROR',
      res.ok,
      out || `Hotspot TCP (${targetIp}:${targetPort}) completed.`
    );
  }

  // 8. SWITCHBOARD ROOM DIRECTIVE PLANE
  if (plane === 'switchboard') {
    const snap = sharedSwitchboardRoom.getSnapshot();
    if (!snap.connected) {
      return finish(
        'ERROR',
        false,
        'Switchboard Room is offline. Connect to a room in Connections -> Switchboard to dispatch room directives.'
      );
    }
    const targetPeer = snap.peers.find(
      (p) => p.peerId !== snap.selfPeerId && (p.role === 'device_agent' || p.role === 'pocket_controller')
    );
    if (!targetPeer) {
      return finish(
        'ERROR',
        false,
        `Room "${snap.room}" is active (${snap.peers.length} peer), but no Device Agent or Pocket Controller phone has joined yet.`
      );
    }
    const trimmed = command.trim();
    const upper = trimmed.toUpperCase();
    const isKnownDirective = [
      'DEVICE_HEALTH',
      'DISMISS_SETUP',
      'LAUNCH_HOME',
      'APPLY_TESTDPC_POLICIES',
      'REBOOT_SAFE',
      'START_HOTSPOT_CONTROL',
      'STOP_HOTSPOT_CONTROL',
      'HOTSPOT_STATUS',
      'ENABLE_USB_DEBUGGING',
    ].includes(upper);
    const res = isKnownDirective
      ? await sharedSwitchboardRoom.sendDirective(upper, {}, targetPeer.peerId)
      : await sharedSwitchboardRoom.sendDirective('RUN_OTG_ADB', { command: trimmed }, targetPeer.peerId);
    return finish(
      res.ok ? 'LIVE_SWITCHBOARD_WS' : 'ERROR',
      res.ok,
      `[${targetPeer.deviceName}] ${res.output}`
    );
  }

  // 9. UDP / QUIC / SCTP / DCCP TRANSPORT PLANES
  if (plane === 'udp' || plane === 'quic' || plane === 'sctp' || plane === 'dccp') {
    const proto: NetworkTransportProtocolId = plane;
    const outcome = await networkTransportClient.dispatchCommand(proto, command);
    const modeTagByProto: Record<NetworkTransportProtocolId, ExecutionModeTag> = {
      udp: 'LIVE_UDP_DATAGRAM',
      quic: 'LIVE_QUIC_STREAM',
      sctp: 'LIVE_SCTP_ASSOCIATION',
      dccp: 'LIVE_DCCP_DATAGRAM',
    };
    const stepTrace = outcome.handshakeSteps.length > 0 ? `\n${outcome.handshakeSteps.join('\n')}` : '';
    const metrics = `[${outcome.packetSummary} | ${outcome.bytesSent}B TX / ${outcome.bytesReceived}B RX | ${outcome.durationMs}ms | via=${outcome.via}]`;
    const body = outcome.ok
      ? `${metrics}${stepTrace}\n${outcome.stdout || '(empty reply)'}`
      : `${metrics}${stepTrace}\n${outcome.error || outcome.stdout || 'Transport exchange failed.'}`;
    return finish(outcome.ok ? modeTagByProto[proto] : 'ERROR', outcome.ok, body);
  }

  // 10. OSI 7-LAYER STACK INSPECTOR & ENCAPSULATION BUS
  if (plane === 'osi') {
    const res = await osiLayerClient.executeConsoleCommand(command);
    return finish(res.ok ? 'LIVE_OSI_STACK' : 'ERROR', res.ok, res.output);
  }

  return finish('ERROR', false, `Unsupported plane: ${plane}`);
}

export const DUAL_PLANE_MACROS: DualPlaneMacro[] = [
  {
    id: 'android_instant_stage',
    name: 'Host + Phone: Instant OOBE Stage (38ms)',
    description: 'Resets host adb daemon if needed, sets device_provisioned=1 & user_setup_complete=1, and returns to Launcher.',
    scopeLabel: 'HOST + ADB',
    steps: [
      { plane: 'host', command: 'adb devices', label: 'Verify host USB ADB enumeration' },
      { plane: 'adb', command: 'settings put global device_provisioned 1 ; settings put secure user_setup_complete 1 ; am start -a android.intent.action.MAIN -c android.intent.category.HOME', label: 'Inject OOBE completion over USB ADB' },
    ],
  },
  {
    id: 'iphone_full_itunes_unpair',
    name: 'Phone + Host: iPhone Force-Unpair & Clear Pairing Records',
    description: 'Revokes Lockdown trust + disables Wi-Fi Sync on iPhone, then unpairs and removes workstation lockdown records.',
    scopeLabel: 'iOS + HOST',
    steps: [
      { plane: 'ios', command: 'clear-pairing', label: 'Revoke lockdownd HostID & disable EnableWifiSync' },
      { plane: 'host', command: 'idevicepair list || true', label: 'Inspect paired iOS host records' },
    ],
  },
  {
    id: 'dfir_read_only_triage',
    name: 'Phone: Read-Only DFIR Identity & Lock Probe',
    description: 'Queries model, serial, FRP partition, bootloader lock state, and Device Owner DPM status.',
    scopeLabel: 'USB ADB',
    steps: [
      { plane: 'adb', command: 'getprop ro.product.model ; getprop ro.serialno ; getprop ro.frp.pst ; getprop ro.boot.flash.locked ; dpm list-owners', label: 'Query read-only hardware & lock posture' },
    ],
  },
  {
    id: 'fastboot_bootloader_probe',
    name: 'Phone: Fastboot Bootloader & Slot Audit',
    description: 'Reads bootloader unlock status, active A/B slot, and product descriptor over WebUSB Fastboot.',
    scopeLabel: 'FASTBOOT',
    steps: [
      { plane: 'fastboot', command: 'getvar:unlocked', label: 'Read bootloader lock flag' },
      { plane: 'fastboot', command: 'getvar:current-slot', label: 'Read active A/B slot' },
    ],
  },
  {
    id: 'uart_modem_probe',
    name: 'Serial COM: AT Modem Identity Probe',
    description: 'Sends ATI & AT+CGSN over the open WebSerial COM/UART bridge.',
    scopeLabel: 'SERIAL',
    steps: [
      { plane: 'serial', command: 'ATI', label: 'Query modem manufacturer & firmware' },
      { plane: 'serial', command: 'AT+CGSN', label: 'Query hardware IMEI over AT port' },
    ],
  },
];

export { generateHostBridgeNodeScript };

export function generateLinuxBridgeLauncherSh(
  token: string,
  port = DEFAULT_HOST_BRIDGE_PORT,
  switchboardWsUrl?: string,
  roomCode?: string
): string {
  const safeToken = token.replace(/['"\\$`]/g, '');
  const safeSw = (switchboardWsUrl || '').replace(/['"\\$`]/g, '').trim();
  const safeRoom = (roomCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().trim();
  const tunnelArgs =
    safeSw && safeRoom ? ` --switchboard "${safeSw}" --room "${safeRoom}"` : '';
  const bridgeScript = generateHostBridgeNodeScript(safeToken, port);
  return `#!/usr/bin/env bash
# PowerStage Pro — 1-Click Linux Host Bridge Launcher
# Run: chmod +x launch-powerstage-bridge.sh && ./launch-powerstage-bridge.sh
set -euo pipefail

DIR="$HOME/.powerstage-bridge"
mkdir -p "$DIR"

cat <<'POWERSTAGE_BRIDGE_EOF' > "$DIR/powerstage-host-bridge.mjs"
${bridgeScript}POWERSTAGE_BRIDGE_EOF

echo "============================================================"
echo " PowerStage Pro Host Bridge (Linux)"
echo "============================================================"
if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js not found. Install via: sudo apt install -y nodejs  (or dnf install -y nodejs)"
  exit 1
fi
if command -v adb >/dev/null 2>&1; then
  echo "[+] Native ADB detected: $(command -v adb)"
  adb start-server >/dev/null 2>&1 || true
else
  echo "[i] Tip: Install Android Platform Tools for ADB: sudo apt install -y adb"
fi

# Stop any prior node powerstage-host-bridge instance safely without killing this shell
[ -f "$DIR/bridge.pid" ] && kill "$(cat "$DIR/bridge.pid")" 2>/dev/null || true
for d in /proc/[0-9]*; do
  p=\${d#/proc/}
  [ "$p" = "$$" ] || [ "$p" = "$PPID" ] && continue
  c=$(tr '\\0' ' ' < "$d/cmdline" 2>/dev/null || true)
  case "$c" in node\\ *powerstage-host-bridge*|*/node\\ *powerstage-host-bridge*) kill "$p" 2>/dev/null || true;; esac
done
sleep 0.3

echo "[+] Starting bridge with LAN mode enabled on port ${port} (auto-falls back to $((${port}+1)) if busy)..."
echo "[+] For direct HTTPS browser tunnel without Switchboard, run in another terminal:"
echo "    cloudflared tunnel --url http://127.0.0.1:${port}"
echo ""
POWERSTAGE_BRIDGE_TOKEN="${safeToken}" POWERSTAGE_BRIDGE_PORT="${port}" node "$DIR/powerstage-host-bridge.mjs" --lan${tunnelArgs}
`;
}

export function generateMacLinuxBridgeLauncherSh(
  token: string,
  port = DEFAULT_HOST_BRIDGE_PORT,
  switchboardWsUrl?: string,
  roomCode?: string
): string {
  return generateLinuxBridgeLauncherSh(token, port, switchboardWsUrl, roomCode);
}

export function generateWindowsBridgeLauncherPs1(
  token: string,
  port = DEFAULT_HOST_BRIDGE_PORT,
  switchboardWsUrl?: string,
  roomCode?: string
): string {
  const safeToken = token.replace(/['"`$]/g, '');
  const safeSw = (switchboardWsUrl || '').replace(/['"`$]/g, '').trim();
  const safeRoom = (roomCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().trim();
  const bridgeScript = generateHostBridgeNodeScript(safeToken, port);
  const swArg = safeSw && safeRoom ? `,"--switchboard","${safeSw}","--room","${safeRoom}"` : '';
  return `# PowerStage Pro — 1-Click Windows Host Bridge Launcher
# Run in PowerShell: Set-ExecutionPolicy -Scope Process Unrestricted; .\\launch-powerstage-bridge.ps1
$ErrorActionPreference = "Stop"
$BridgeDir = Join-Path $HOME ".powerstage-bridge"
New-Item -ItemType Directory -Force -Path $BridgeDir | Out-Null
$ScriptPath = Join-Path $BridgeDir "powerstage-host-bridge.mjs"

$BridgeCode = @'
${bridgeScript}
'@
Set-Content -Path $ScriptPath -Value $BridgeCode -Encoding UTF8

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " PowerStage Pro Host Bridge (Windows)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[!] Node.js not found. Install via: winget install OpenJS.NodeJS.LTS" -ForegroundColor Red
  exit 1
}
if (Get-Command adb -ErrorAction SilentlyContinue) {
  Write-Host "[+] Native ADB detected: $((Get-Command adb).Source)" -ForegroundColor Green
  & adb start-server | Out-Null
} else {
  Write-Host "[i] Optional ADB tip: winget install Google.PlatformTools" -ForegroundColor Yellow
}

$env:POWERSTAGE_BRIDGE_TOKEN = "${safeToken}"
$env:POWERSTAGE_BRIDGE_PORT = "${port}"
Write-Host "[+] Starting Host Bridge on port ${port} (--lan)..." -ForegroundColor Green
& node $ScriptPath "--lan"${swArg}
`;
}

export function generateWindowsOneLinerPs(
  token: string,
  switchboardWsUrl?: string,
  roomCode?: string,
  port = DEFAULT_HOST_BRIDGE_PORT
): string {
  const safeToken = token.replace(/['"`$]/g, '');
  const safeSw = (switchboardWsUrl || '').replace(/['"`$]/g, '').trim();
  const safeRoom = (roomCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().trim();
  const tunnelArgs = safeSw && safeRoom ? ` --switchboard "${safeSw}" --room "${safeRoom}"` : '';
  return `$f=Get-ChildItem "$HOME\\Downloads\\powerstage-host-bridge*.mjs","$HOME\\.powerstage-bridge\\powerstage-host-bridge.mjs" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1; if(-not $f){Write-Host "Click Download Bridge (.mjs) first, then re-run." -ForegroundColor Yellow}else{$env:POWERSTAGE_BRIDGE_TOKEN="${safeToken}"; $env:POWERSTAGE_BRIDGE_PORT="${port}"; node $f.FullName --lan${tunnelArgs}}`;
}

export function generateMacLinuxOneLinerSh(
  token: string,
  switchboardWsUrl?: string,
  roomCode?: string,
  port = DEFAULT_HOST_BRIDGE_PORT
): string {
  const safeToken = token.replace(/['"\\$`]/g, '');
  const safeSw = (switchboardWsUrl || '').replace(/['"\\$`]/g, '').trim();
  const safeRoom = (roomCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().trim();
  const tunnelArgs = safeSw && safeRoom ? ` --switchboard "${safeSw}" --room "${safeRoom}"` : '';
  return `F=$(ls -t ~/Downloads/powerstage-host-bridge*.mjs ~/.powerstage-bridge/powerstage-host-bridge.mjs 2>/dev/null | head -n1); if [ -n "$F" ]; then POWERSTAGE_BRIDGE_TOKEN="${safeToken}" POWERSTAGE_BRIDGE_PORT="${port}" node "$F" --lan${tunnelArgs}; else echo "Download powerstage-host-bridge.mjs first, then re-run."; fi`;
}

export function generateTermuxFindAndRunOneLiner(
  token: string,
  switchboardWsUrl?: string,
  roomCode?: string,
  port = DEFAULT_HOST_BRIDGE_PORT
): string {
  const safeToken = token.replace(/['"\\$`]/g, '');
  const safeSw = (switchboardWsUrl || '').replace(/['"\\$`]/g, '').trim();
  const safeRoom = (roomCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().trim();
  const tunnelArgs =
    safeSw && safeRoom ? ` --switchboard "${safeSw}" --room "${safeRoom}"` : '';
  return `(command -v node >/dev/null 2>&1 && command -v adb >/dev/null 2>&1 || pkg install -y nodejs android-tools) && (command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true) && ([ -f ~/.powerstage-bridge/bridge.pid ] && kill "$(cat ~/.powerstage-bridge/bridge.pid)" 2>/dev/null || true) && (for d in /proc/[0-9]*; do p=\${d#/proc/}; [ "$p" = "$$" ] || [ "$p" = "$PPID" ] && continue; c=$(tr '\\0' ' ' < "$d/cmdline" 2>/dev/null || true); case "$c" in node\\ *powerstage-host-bridge*|*/node\\ *powerstage-host-bridge*) kill "$p" 2>/dev/null || true;; esac; done; sleep 0.4) && { [ -d ~/storage/downloads ] || { termux-setup-storage; sleep 2; }; } && F=$(ls -t ~/storage/downloads/powerstage-host-bridge*.mjs /sdcard/Download/powerstage-host-bridge*.mjs ~/downloads/powerstage-host-bridge*.mjs ~/powerstage-host-bridge*.mjs 2>/dev/null | head -n1) && if [ -n "$F" ]; then [ "$F" = "$HOME/powerstage-host-bridge.mjs" ] || cp "$F" ~/powerstage-host-bridge.mjs; POWERSTAGE_BRIDGE_TOKEN="${safeToken}" POWERSTAGE_BRIDGE_PORT="${port}" node ~/powerstage-host-bridge.mjs --lan --self-adb${tunnelArgs}; else echo "[!] File not found. Tap Raw .mjs in Chrome (saves to /sdcard/Download), allow Termux storage access, and paste again."; fi`;
}

export function generateTermuxSelfLoopbackCommand(
  token: string,
  adbPort = 5555,
  pairPortCode?: { pairPort?: string; pairCode?: string },
  bridgePort = DEFAULT_HOST_BRIDGE_PORT
): string {
  const safeToken = token.replace(/['"\\$`]/g, '');
  const cleanPort = Number.isFinite(adbPort) && adbPort > 0 && adbPort <= 65535 ? Math.round(adbPort) : 5555;
  const pairPrefix =
    pairPortCode?.pairPort && pairPortCode?.pairCode
      ? `adb pair 127.0.0.1:${pairPortCode.pairPort.replace(/[^0-9]/g, '')} ${pairPortCode.pairCode.replace(/[^0-9]/g, '')} && `
      : '';
  return `pkg install -y nodejs android-tools && (command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true) && ${pairPrefix}adb connect 127.0.0.1:${cleanPort} && POWERSTAGE_BRIDGE_TOKEN="${safeToken}" POWERSTAGE_BRIDGE_PORT="${bridgePort}" node ~/powerstage-host-bridge.mjs --self-adb --adb-port ${cleanPort}`;
}

export function generateTermuxBridgeLauncherSh(
  token: string,
  port = DEFAULT_HOST_BRIDGE_PORT,
  switchboardWsUrl?: string,
  roomCode?: string
): string {
  const safeToken = token.replace(/['"\\$`]/g, '');
  const safeSw = (switchboardWsUrl || '').replace(/['"\\$`]/g, '').trim();
  const safeRoom = (roomCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().trim();
  const tunnelArgs =
    safeSw && safeRoom ? ` --switchboard "${safeSw}" --room "${safeRoom}"` : '';
  const bridgeScript = generateHostBridgeNodeScript(safeToken, port);
  return `#!/data/data/com.termux/files/usr/bin/bash
# PowerStage Pro — 1-Tap Android Termux Host Bridge Launcher
# Run in Termux: bash /sdcard/Download/launch-powerstage-termux.sh
set -e

pkg install -y nodejs android-tools
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true

DIR="$HOME/.powerstage-bridge"
mkdir -p "$DIR"

cat <<'POWERSTAGE_BRIDGE_EOF' > "$DIR/powerstage-host-bridge.mjs"
${bridgeScript}POWERSTAGE_BRIDGE_EOF

[ -f "$DIR/bridge.pid" ] && kill "$(cat "$DIR/bridge.pid")" 2>/dev/null || true
for d in /proc/[0-9]*; do
  p=\${d#/proc/}
  [ "$p" = "$$" ] || [ "$p" = "$PPID" ] && continue
  c=$(tr '\\0' ' ' < "$d/cmdline" 2>/dev/null || true)
  case "$c" in node\\ *powerstage-host-bridge*|*/node\\ *powerstage-host-bridge*) kill "$p" 2>/dev/null || true;; esac
done
sleep 0.3

echo "============================================================"
echo " PowerStage Pro Host Bridge (Android Termux)"
echo "============================================================"
echo "[+] Termux Wake-Lock enabled so Android keeps port ${port} awake."
echo "[+] Starting WebSocket Bridge on 0.0.0.0:${port} (--lan, auto-falls back if busy)..."
echo "[+] Need an encrypted wss:// address? Run in a 2nd session:"
echo "    pkg install -y cloudflared && cloudflared tunnel --url http://127.0.0.1:${port}"
POWERSTAGE_BRIDGE_TOKEN="${safeToken}" POWERSTAGE_BRIDGE_PORT="${port}" node "$DIR/powerstage-host-bridge.mjs" --lan${tunnelArgs}
`;
}

export function generateTermuxTransportListenerCommand(
  token: string,
  switchboardWsUrl?: string,
  roomCode?: string,
  port = DEFAULT_HOST_BRIDGE_PORT
): string {
  const safeToken = token.replace(/['"\\$`]/g, '');
  const safeSw = (switchboardWsUrl || '').replace(/['"\\$`]/g, '').trim();
  const safeRoom = (roomCode || '').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().trim();
  const tunnelArgs =
    safeSw && safeRoom ? ` --switchboard "${safeSw}" --room "${safeRoom}"` : '';
  return `pkg install -y nodejs android-tools && (command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock || true) && POWERSTAGE_BRIDGE_TOKEN="${safeToken}" POWERSTAGE_BRIDGE_PORT="${port}" node ~/powerstage-host-bridge.mjs --lan --self-adb --transports${tunnelArgs}`;
}



