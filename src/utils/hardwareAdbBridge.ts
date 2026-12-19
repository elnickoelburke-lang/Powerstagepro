/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  registerUniversalAdbShellDelegate,
  sharedWebUsbAdb,
} from './webUsbAdbTransport';
export { sharedWebUsbAdb };
import {
  executeHostBridgeCommand,
  loadHostBridgeConfig,
  pingHostBridge,
} from './dualPlaneCommandBus';
import { sharedHostWsClient } from './hostWebSocketClient';
import { sharedSwitchboardRoom } from './switchboardRoomClient';
import {
  registerUniversalFastbootDelegate,
  sharedWebUsbFastboot,
} from './webUsbFastbootTransport';
import {
  dispatchNativeWebViewProtocol,
  getNativeWebViewCapabilities,
  isNativeWebViewAvailable,
  type NativeWebViewCapabilities,
  POWERSTAGE_PROTOCOL_VERSION,
} from './nativeWebViewBridge';
import {
  sanitizeAdbSerialToken,
  transportSelectionStore,
  type ConnectedAdbTarget,
  type PreferredAdbTransport,
  type TransportSelectionSnapshot,
} from './transportSelection';
import { internalCentralBrainRuntime } from './internalCentralBrainRuntime';

export type { PreferredAdbTransport, ConnectedAdbTarget, TransportSelectionSnapshot };

export function subscribeTransportSelection(
  listener: (snap: TransportSelectionSnapshot) => void
): () => void {
  return transportSelectionStore.subscribe(listener);
}

export function getTransportSelection(): TransportSelectionSnapshot {
  return transportSelectionStore.getSnapshot();
}

export function setPreferredTransport(transport: PreferredAdbTransport): void {
  transportSelectionStore.setPreferredTransport(transport);
}

export function setTargetSerial(serial: string): void {
  transportSelectionStore.setTargetSerial(serial);
}

export type AnyShellTransportTag =
  | 'NATIVE_WEBVIEW'
  | 'WEBUSB_ADB'
  | 'HOST_BRIDGE_ADB'
  | 'SWITCHBOARD_WSS'
  | 'HOTSPOT_TCP'
  | 'WEBUSB_FASTBOOT'
  | 'HARDWARE_REQUIRED';

export interface LiveAdbExecutionResult {
  ok: boolean;
  transport: AnyShellTransportTag;
  stdout: string;
  stderr?: string;
  error?: string;
  latencyMs?: number;
  targetSerial?: string;
}

export interface SameDeviceExecutionProbe {
  protocol: string;
  activeChannel: 'native_webview' | 'loopback_ws' | 'loopback_http' | 'webusb_adb' | 'none';
  isSameDeviceCapable: boolean;
  nativeWebView: NativeWebViewCapabilities;
  loopbackBridge: {
    online: boolean;
    transport: 'ws' | 'http' | 'offline';
    url: string;
    hostname?: string;
    platform?: string;
    arch?: string;
    latencyMs?: number;
    deviceCount: number;
    hasSelfLoopbackDevice: boolean;
    error?: string;
  };
  webusbConnected: boolean;
  availableTargets: ConnectedAdbTarget[];
}

export function collectConnectedTargets(): ConnectedAdbTarget[] {
  const targets: ConnectedAdbTarget[] = [];
  const nativeCaps = getNativeWebViewCapabilities();
  if (nativeCaps.available) {
    targets.push({
      id: 'native:self',
      serial: 'self-webview',
      label: `${nativeCaps.manufacturer || 'Android'} ${nativeCaps.model || 'Host'} (WebView DPM)`,
      transport: 'native_webview',
      state: 'device',
      model: nativeCaps.model,
      isSelfLoopback: true,
    });
  }

  if (sharedWebUsbAdb.isConnected()) {
    const info = sharedWebUsbAdb.getSessionInfo();
    const serial = info?.serialNumber || 'webusb-adb';
    targets.push({
      id: `webusb:${serial}`,
      serial,
      label: `${info?.productName || 'WebUSB Android'} (${serial})`,
      transport: 'webusb_adb',
      state: 'device',
      model: info?.productName,
    });
  }

  const wsDevices = sharedHostWsClient.getSnapshot().devices || [];
  for (const dev of wsDevices) {
    const isSelf =
      dev.serial.startsWith('127.0.0.1:') ||
      dev.serial.startsWith('localhost:') ||
      dev.serial === 'self-device' ||
      dev.serial === '127.0.0.1:self';
    targets.push({
      id: `host:${dev.serial}`,
      serial: dev.serial,
      label: `${dev.model || dev.device || 'ADB Target'} (${dev.serial})`,
      transport: 'host_bridge',
      state: dev.state || 'device',
      model: dev.model,
      isSelfLoopback: isSelf,
    });
  }

  return targets;
}

export async function refreshConnectedTargets(force = false): Promise<ConnectedAdbTarget[]> {
  if (sharedHostWsClient.isReady()) {
    await sharedHostWsClient.refreshDevices().catch(() => null);
  } else {
    const cfg = loadHostBridgeConfig();
    const health = await pingHostBridge(cfg, { silent: !force, force });
    if (health.online && sharedHostWsClient.isReady()) {
      await sharedHostWsClient.refreshDevices().catch(() => null);
    }
  }
  const targets = collectConnectedTargets();
  transportSelectionStore.setAvailableTargets(targets);
  return targets;
}

let hostWsSubscriptionArmed = false;
sharedHostWsClient.subscribe(() => {
  if (!hostWsSubscriptionArmed) return;
  const targets = collectConnectedTargets();
  transportSelectionStore.setAvailableTargets(targets);
});
hostWsSubscriptionArmed = true;
queueMicrotask(() => {
  try {
    const targets = collectConnectedTargets();
    transportSelectionStore.setAvailableTargets(targets);
  } catch {
    // Ignore early probe failure outside browser context
  }
});

type ExtendedAdbLane =
  | 'native_webview'
  | 'webusb_adb'
  | 'host_bridge'
  | 'switchboard_wss'
  | 'hotspot_tcp';

function readPersistedHotspotEndpoint(): { enabled: boolean; ip: string; port: number } | null {
  try {
    const raw = localStorage.getItem('powerstage_hotspot_control_cfg_v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.enabled) return null;
    return {
      enabled: true,
      ip: String(parsed.targetGatewayIp || '192.168.43.1'),
      port: Number(parsed.targetGatewayPort || 9877),
    };
  } catch {
    return null;
  }
}

function getLiveSwitchboardPeerId(): string | null {
  const room = sharedSwitchboardRoom.getSnapshot();
  if (!room.connected) return null;
  const peer = room.peers.find((p) => p.peerId !== room.selfPeerId);
  return peer?.peerId || null;
}

function resolveOrderedTransports(
  preferred: PreferredAdbTransport,
  selectedSerial: string,
  targets: ConnectedAdbTarget[]
): ExtendedAdbLane[] {
  const baseOrder: ExtendedAdbLane[] = [
    'native_webview',
    'host_bridge',
    'webusb_adb',
    'switchboard_wss',
    'hotspot_tcp',
  ];

  if (preferred !== 'auto') {
    return [preferred, ...baseOrder.filter((t) => t !== preferred)];
  }

  if (selectedSerial) {
    const match = targets.find((t) => t.serial === selectedSerial);
    if (match) {
      return [match.transport, ...baseOrder.filter((t) => t !== match.transport)];
    }
  }

  return baseOrder;
}

function resolveHostSerialArg(selectedSerial: string, targets: ConnectedAdbTarget[]): string | undefined {
  const clean = sanitizeAdbSerialToken(selectedSerial);
  if (!clean || clean === 'self-webview' || clean === 'webusb-adb') return undefined;
  const hostMatch = targets.find((t) => t.transport === 'host_bridge' && t.serial === clean);
  if (hostMatch) return clean;
  // Also forward valid TCP/USB host serials directly when Host Bridge owns adb
  return targets.some((t) => t.transport === 'host_bridge') ? clean : undefined;
}

/**
 * Executes an ADB shell / host-device directive across ANY live connectivity method:
 * 1) Same-device Android WebView @JavascriptInterface (window.PowerStageNative)
 * 2) Local Loopback WebSocket / HTTP Bridge (`ws://127.0.0.1:8765` or `http://127.0.0.1:8765` — Windows/macOS/Linux/Android Termux/Companion WebView)
 * 3) Direct WebUSB ADB transport
 * 4) Switchboard WSS Room peer relay
 * 5) Wi-Fi Hotspot TCP :9877 relay
 * Supports smart automatic failover across live transports unless explicitly disabled.
 */
export async function executeLiveAdbShell(
  shellCmd: string,
  opts?: { allowFailover?: boolean }
): Promise<LiveAdbExecutionResult> {
  return internalCentralBrainRuntime.runOrderedPipeline(
    {
      domain: 'stage',
      channelId: transportSelectionStore.getSnapshot().preferredTransport === 'auto'
        ? 'webusb_adb'
        : transportSelectionStore.getSnapshot().preferredTransport,
      operation: `adb shell ${shellCmd.slice(0, 72)}`,
      command: shellCmd,
      ownerFeature: 'HardwareAdbBridge·Shell',
    },
    async () => executeLiveAdbShellInner(shellCmd, opts)
  );
}

async function executeLiveAdbShellInner(
  shellCmd: string,
  opts?: { allowFailover?: boolean }
): Promise<LiveAdbExecutionResult> {
  const t0 = Date.now();
  const allowFailover = opts?.allowFailover !== false;
  const sel = transportSelectionStore.getSnapshot();
  const order = resolveOrderedTransports(sel.preferredTransport, sel.targetSerial, sel.availableTargets);
  const hostSerial = resolveHostSerialArg(sel.targetSerial, sel.availableTargets);

  const tryNative = async (): Promise<LiveAdbExecutionResult | null> => {
    if (!isNativeWebViewAvailable()) return null;
    const res = dispatchNativeWebViewProtocol('exec_adb_shell', {
      command: shellCmd.replace(/^adb\s+shell\s+/i, '').trim(),
    });
    return {
      ok: res.ok,
      transport: 'NATIVE_WEBVIEW',
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      error: res.ok ? undefined : res.error || res.stderr || `Native WebView exit code ${res.exitCode}`,
      latencyMs: Date.now() - t0,
      targetSerial: 'self-webview',
    };
  };

  const tryWebUsb = async (): Promise<LiveAdbExecutionResult | null> => {
    if (!sharedWebUsbAdb.isConnected()) return null;
    try {
      const stdout = await sharedWebUsbAdb.shell(shellCmd);
      return {
        ok: true,
        transport: 'WEBUSB_ADB',
        stdout: stdout ?? '',
        latencyMs: Date.now() - t0,
        targetSerial: sharedWebUsbAdb.getSessionInfo()?.serialNumber || 'webusb-adb',
      };
    } catch (err: any) {
      return {
        ok: false,
        transport: 'WEBUSB_ADB',
        stdout: '',
        error: err?.message || 'WebUSB ADB shell execution failed',
        latencyMs: Date.now() - t0,
      };
    }
  };

  const tryHostBridge = async (): Promise<LiveAdbExecutionResult | null> => {
    if (sharedHostWsClient.isReady()) {
      const res = await sharedHostWsClient.execAdbShell(shellCmd, hostSerial);
      return {
        ok: res.ok,
        transport: 'HOST_BRIDGE_ADB',
        stdout: res.stdout || '',
        stderr: res.stderr || '',
        error: res.ok ? undefined : res.error || res.stderr || `Host WS ADB exit code ${res.exitCode}`,
        latencyMs: res.durationMs ?? Date.now() - t0,
        targetSerial: hostSerial,
      };
    }

    const cfg = loadHostBridgeConfig();
    const health = await pingHostBridge(cfg, { silent: true });
    if (!health.online) return null;

    if (sharedHostWsClient.isReady()) {
      const res = await sharedHostWsClient.execAdbShell(shellCmd, hostSerial);
      return {
        ok: res.ok,
        transport: 'HOST_BRIDGE_ADB',
        stdout: res.stdout || '',
        stderr: res.stderr || '',
        error: res.ok ? undefined : res.error || res.stderr || `Host WS ADB exit code ${res.exitCode}`,
        latencyMs: res.durationMs ?? Date.now() - t0,
        targetSerial: hostSerial,
      };
    }

    const escaped = shellCmd.replace(/"/g, '\\"');
    const serialFlag = hostSerial ? `-s ${hostSerial} ` : '';
    const res = await executeHostBridgeCommand(cfg, `adb ${serialFlag}shell "${escaped}"`);
    return {
      ok: res.ok,
      transport: 'HOST_BRIDGE_ADB',
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      error: res.ok ? undefined : res.error || res.stderr || `Host ADB exit code ${res.exitCode}`,
      latencyMs: Date.now() - t0,
      targetSerial: hostSerial,
    };
  };

  const trySwitchboard = async (): Promise<LiveAdbExecutionResult | null> => {
    const targetPeerId = getLiveSwitchboardPeerId();
    if (!targetPeerId) return null;
    const res = await sharedSwitchboardRoom.sendDirective(
      'EXEC_ADB_SHELL',
      { command: shellCmd.replace(/^adb\s+shell\s+/i, '').trim() },
      targetPeerId
    );
    return {
      ok: res.ok,
      transport: 'SWITCHBOARD_WSS',
      stdout: res.output || '',
      error: res.ok ? undefined : res.output || 'Switchboard peer ADB execution failed',
      latencyMs: Date.now() - t0,
      targetSerial: targetPeerId,
    };
  };

  const tryHotspotTcp = async (): Promise<LiveAdbExecutionResult | null> => {
    const hs = readPersistedHotspotEndpoint();
    if (!hs || !sharedHostWsClient.isReady()) return null;
    const res = await sharedHostWsClient.sendHotspotTcpCommand(hs.ip, hs.port, {
      type: 'adb_shell',
      command: shellCmd.replace(/^adb\s+shell\s+/i, '').trim(),
    });
    const hsOut =
      res.stdout ||
      (res.responseJson ? JSON.stringify(res.responseJson) : '') ||
      res.stderr ||
      '';
    return {
      ok: res.ok,
      transport: 'HOTSPOT_TCP',
      stdout: hsOut,
      error: res.ok ? undefined : res.error || hsOut || 'Hotspot TCP ADB execution failed',
      latencyMs: Date.now() - t0,
      targetSerial: `${hs.ip}:${hs.port}`,
    };
  };

  const candidates: ExtendedAdbLane[] =
    !allowFailover && sel.preferredTransport !== 'auto'
      ? [sel.preferredTransport]
      : order;

  let firstFailure: LiveAdbExecutionResult | null = null;
  for (const ch of candidates) {
    const result =
      ch === 'native_webview'
        ? await tryNative()
        : ch === 'webusb_adb'
          ? await tryWebUsb()
          : ch === 'host_bridge'
            ? await tryHostBridge()
            : ch === 'switchboard_wss'
              ? await trySwitchboard()
              : await tryHotspotTcp();

    if (!result) continue;
    if (result.ok) return result;
    if (!firstFailure) firstFailure = result;
    if (!allowFailover) return result;
  }

  if (firstFailure) return firstFailure;

  return {
    ok: false,
    transport: 'HARDWARE_REQUIRED',
    stdout: '',
    error:
      sel.preferredTransport !== 'auto' && !allowFailover
        ? `Selected transport "${sel.preferredTransport}" is not connected. Switch transport to Auto or attach the target device.`
        : 'Hardware required: open inside PowerStage Companion WebView, start the local WebSocket Host Bridge on 127.0.0.1:8765 (--self-adb), attach WebUSB ADB, or connect a Switchboard / Hotspot peer.',
    latencyMs: Date.now() - t0,
  };
}

/**
 * Executes a raw `adb ...` command via ANY connected transport:
 * Native WebView bridge, Local Loopback WebSocket / HTTP Bridge, WebUSB ADB, Switchboard WSS, or Hotspot TCP.
 */
export async function executeLiveHostAdb(adbArgs: string): Promise<LiveAdbExecutionResult> {
  return internalCentralBrainRuntime.runOrderedPipeline(
    {
      domain: 'connect',
      channelId: transportSelectionStore.getSnapshot().preferredTransport === 'auto'
        ? 'host_bridge'
        : transportSelectionStore.getSnapshot().preferredTransport,
      operation: `adb ${adbArgs.slice(0, 72)}`,
      command: `adb ${adbArgs}`,
      ownerFeature: 'HardwareAdbBridge·HostAdb',
    },
    async () => executeLiveHostAdbInner(adbArgs)
  );
}

async function executeLiveHostAdbInner(adbArgs: string): Promise<LiveAdbExecutionResult> {
  const t0 = Date.now();
  const sel = transportSelectionStore.getSnapshot();
  const hostSerial = resolveHostSerialArg(sel.targetSerial, sel.availableTargets);
  const baseOrder: ExtendedAdbLane[] = [
    'native_webview',
    'host_bridge',
    'webusb_adb',
    'switchboard_wss',
    'hotspot_tcp',
  ];
  const candidates: ExtendedAdbLane[] =
    sel.preferredTransport !== 'auto'
      ? [sel.preferredTransport, ...baseOrder.filter((x) => x !== sel.preferredTransport)]
      : baseOrder;

  let firstFailure: LiveAdbExecutionResult | null = null;
  for (const ch of candidates) {
    if (ch === 'native_webview' && isNativeWebViewAvailable()) {
      const trimmed = adbArgs.trim();
      const op = trimmed.startsWith('shell ') ? 'exec_adb_shell' : 'exec_raw_adb';
      const payload =
        op === 'exec_adb_shell'
          ? { command: trimmed.slice(6).trim() }
          : { adbArgs: trimmed };
      const res = dispatchNativeWebViewProtocol(op, payload);
      const out: LiveAdbExecutionResult = {
        ok: res.ok,
        transport: 'NATIVE_WEBVIEW',
        stdout: res.stdout || '',
        stderr: res.stderr || '',
        error: res.ok ? undefined : res.error || res.stderr || `Native WebView exit code ${res.exitCode}`,
        latencyMs: Date.now() - t0,
        targetSerial: 'self-webview',
      };
      if (out.ok) return out;
      if (!firstFailure) firstFailure = out;
    }

    if (ch === 'host_bridge') {
      if (sharedHostWsClient.isReady()) {
        const res = await sharedHostWsClient.execRawAdb(adbArgs, hostSerial);
        const out: LiveAdbExecutionResult = {
          ok: res.ok,
          transport: 'HOST_BRIDGE_ADB',
          stdout: res.stdout || '',
          stderr: res.stderr || '',
          error: res.ok ? undefined : res.error || res.stderr || `Host WS ADB exit code ${res.exitCode}`,
          latencyMs: res.durationMs ?? Date.now() - t0,
          targetSerial: hostSerial,
        };
        if (out.ok) return out;
        if (!firstFailure) firstFailure = out;
      } else {
        const cfg = loadHostBridgeConfig();
        const health = await pingHostBridge(cfg, { silent: true });
        if (health.online) {
          if (sharedHostWsClient.isReady()) {
            const res = await sharedHostWsClient.execRawAdb(adbArgs, hostSerial);
            const out: LiveAdbExecutionResult = {
              ok: res.ok,
              transport: 'HOST_BRIDGE_ADB',
              stdout: res.stdout || '',
              stderr: res.stderr || '',
              error: res.ok ? undefined : res.error || res.stderr || `Host WS ADB exit code ${res.exitCode}`,
              latencyMs: res.durationMs ?? Date.now() - t0,
              targetSerial: hostSerial,
            };
            if (out.ok) return out;
            if (!firstFailure) firstFailure = out;
          } else {
            const serialFlag = hostSerial ? `-s ${hostSerial} ` : '';
            const res = await executeHostBridgeCommand(cfg, `adb ${serialFlag}${adbArgs}`);
            const out: LiveAdbExecutionResult = {
              ok: res.ok,
              transport: 'HOST_BRIDGE_ADB',
              stdout: res.stdout || '',
              stderr: res.stderr || '',
              error: res.ok ? undefined : res.error || res.stderr || `Host ADB exit code ${res.exitCode}`,
              latencyMs: Date.now() - t0,
              targetSerial: hostSerial,
            };
            if (out.ok) return out;
            if (!firstFailure) firstFailure = out;
          }
        }
      }
    }

    if (ch === 'webusb_adb' && sharedWebUsbAdb.isConnected()) {
      const trimmed = adbArgs.trim();
      if (trimmed.startsWith('shell ')) {
        const out = await executeLiveAdbShell(trimmed.slice(6));
        if (out.ok) return out;
        if (!firstFailure) firstFailure = out;
      } else if (trimmed.startsWith('reboot')) {
        const target = trimmed.slice(6).trim();
        const shellFallback = target ? `svc power reboot ${target} || reboot ${target}` : 'svc power reboot || reboot';
        const out = await executeLiveAdbShell(shellFallback);
        if (out.ok) return out;
        if (!firstFailure) firstFailure = out;
      } else if (trimmed === 'get-state') {
        return {
          ok: true,
          transport: 'WEBUSB_ADB',
          stdout: 'device',
          latencyMs: Date.now() - t0,
          targetSerial: sharedWebUsbAdb.getSessionInfo()?.serialNumber || 'webusb-adb',
        };
      } else if (trimmed === 'get-serialno') {
        return {
          ok: true,
          transport: 'WEBUSB_ADB',
          stdout: sharedWebUsbAdb.getSessionInfo()?.serialNumber || 'webusb-adb',
          latencyMs: Date.now() - t0,
          targetSerial: sharedWebUsbAdb.getSessionInfo()?.serialNumber || 'webusb-adb',
        };
      } else if (trimmed.startsWith('devices')) {
        const info = sharedWebUsbAdb.getSessionInfo();
        return {
          ok: true,
          transport: 'WEBUSB_ADB',
          stdout: `List of devices attached\n${info?.serialNumber || 'webusb-adb'}\tdevice\tmodel:${info?.productName || 'Android_WebUSB'}\n`,
          latencyMs: Date.now() - t0,
          targetSerial: info?.serialNumber || 'webusb-adb',
        };
      }
    }

    if (ch === 'switchboard_wss') {
      const peerId = getLiveSwitchboardPeerId();
      if (peerId) {
        const trimmed = adbArgs.trim();
        const isShell = trimmed.startsWith('shell ');
        const res = await sharedSwitchboardRoom.sendDirective(
          isShell ? 'EXEC_ADB_SHELL' : 'EXEC_RAW_ADB',
          isShell ? { command: trimmed.slice(6).trim() } : { adbArgs: trimmed },
          peerId
        );
        const out: LiveAdbExecutionResult = {
          ok: res.ok,
          transport: 'SWITCHBOARD_WSS',
          stdout: res.output || '',
          error: res.ok ? undefined : res.output,
          latencyMs: Date.now() - t0,
          targetSerial: peerId,
        };
        if (out.ok) return out;
        if (!firstFailure) firstFailure = out;
      }
    }

    if (ch === 'hotspot_tcp') {
      const hs = readPersistedHotspotEndpoint();
      const trimmed = adbArgs.trim();
      if (hs && sharedHostWsClient.isReady() && (trimmed.startsWith('shell ') || trimmed.startsWith('reboot'))) {
        const cmd = trimmed.startsWith('shell ')
          ? trimmed.slice(6).trim()
          : trimmed.slice(6).trim()
            ? `svc power reboot ${trimmed.slice(6).trim()} || reboot ${trimmed.slice(6).trim()}`
            : 'svc power reboot || reboot';
        const res = await sharedHostWsClient.sendHotspotTcpCommand(hs.ip, hs.port, {
          type: 'adb_shell',
          command: cmd,
        });
        const hsOut =
          res.stdout ||
          (res.responseJson ? JSON.stringify(res.responseJson) : '') ||
          res.stderr ||
          '';
        const out: LiveAdbExecutionResult = {
          ok: res.ok,
          transport: 'HOTSPOT_TCP',
          stdout: hsOut,
          error: res.ok ? undefined : res.error || hsOut,
          latencyMs: Date.now() - t0,
          targetSerial: `${hs.ip}:${hs.port}`,
        };
        if (out.ok) return out;
        if (!firstFailure) firstFailure = out;
      }
    }
  }

  if (firstFailure) return firstFailure;

  return {
    ok: false,
    transport: 'HARDWARE_REQUIRED',
    stdout: '',
    error:
      'Hardware required: Native WebView bridge, Loopback WebSocket Bridge (127.0.0.1:8765), WebUSB ADB, Switchboard WSS, and Hotspot TCP are offline for this raw adb command.',
    latencyMs: Date.now() - t0,
  };
}

/**
 * Executes a `fastboot ...` command via ANY live Fastboot-capable connectivity method:
 * Direct WebUSB Fastboot -> Local WebSocket/HTTP Host Bridge -> On-Device WebView -> Switchboard WSS Peer.
 */
export async function executeLiveFastboot(fbArgs: string): Promise<LiveAdbExecutionResult> {
  return internalCentralBrainRuntime.runOrderedPipeline(
    {
      domain: 'hardware',
      channelId: 'webusb_fastboot',
      operation: `fastboot ${fbArgs.slice(0, 72)}`,
      command: `fastboot ${fbArgs}`,
      ownerFeature: 'HardwareAdbBridge·Fastboot',
      priority: 'high',
      exclusive: /\b(flash|erase|format|oem\s+unlock|flashing\s+unlock|wipe)\b/i.test(fbArgs),
    },
    async () => executeLiveFastbootInner(fbArgs)
  );
}

async function executeLiveFastbootInner(fbArgs: string): Promise<LiveAdbExecutionResult> {
  const t0 = Date.now();
  const cleanArgs = fbArgs.replace(/^fastboot\s+/i, '').trim();
  if (!cleanArgs) {
    return {
      ok: false,
      transport: 'HARDWARE_REQUIRED',
      stdout: '',
      error: 'Missing Fastboot command argument (example: getvar unlocked).',
      latencyMs: 0,
    };
  }

  if (sharedWebUsbFastboot.isConnected()) {
    try {
      const fbRes = await sharedWebUsbFastboot.command(cleanArgs);
      const text = [...fbRes.infoMessages, `${fbRes.status}${fbRes.payload ? `: ${fbRes.payload}` : ''}`]
        .filter(Boolean)
        .join('\n');
      return {
        ok: fbRes.status !== 'FAIL',
        transport: 'WEBUSB_FASTBOOT',
        stdout: text || fbRes.status,
        error: fbRes.status === 'FAIL' ? text || 'Fastboot command failed' : undefined,
        latencyMs: Date.now() - t0,
        targetSerial: sharedWebUsbFastboot.getSessionInfo()?.serialNumber || 'webusb-fastboot',
      };
    } catch (err: any) {
      // Fall through to Host WebSocket Bridge / Native WebView if WebUSB drops
      void err;
    }
  }

  if (isNativeWebViewAvailable()) {
    const nativeRes = dispatchNativeWebViewProtocol('exec_raw_fastboot', {
      fastbootArgs: cleanArgs,
    });
    if (nativeRes.ok) {
      return {
        ok: true,
        transport: 'NATIVE_WEBVIEW',
        stdout: nativeRes.stdout || '[Native WebView Fastboot OK]',
        stderr: nativeRes.stderr,
        latencyMs: Date.now() - t0,
        targetSerial: 'self-webview',
      };
    }
  }

  const cfg = loadHostBridgeConfig();
  if (sharedHostWsClient.isReady()) {
    const res = await sharedHostWsClient.execHostCommand(`fastboot ${cleanArgs}`);
    return {
      ok: res.ok,
      transport: 'HOST_BRIDGE_ADB',
      stdout: [res.stdout?.trim(), res.stderr?.trim()].filter(Boolean).join('\n'),
      stderr: res.stderr,
      error: res.ok ? undefined : res.error || res.stderr || 'Host Fastboot execution failed',
      latencyMs: res.durationMs ?? Date.now() - t0,
    };
  }

  const health = await pingHostBridge(cfg, { silent: true });
  if (health.online) {
    const res = await executeHostBridgeCommand(cfg, `fastboot ${cleanArgs}`);
    return {
      ok: res.ok,
      transport: 'HOST_BRIDGE_ADB',
      stdout: [res.stdout?.trim(), res.stderr?.trim()].filter(Boolean).join('\n'),
      stderr: res.stderr,
      error: res.ok ? undefined : res.error || res.stderr || 'Host Fastboot execution failed',
      latencyMs: Date.now() - t0,
    };
  }

  const peerId = getLiveSwitchboardPeerId();
  if (peerId) {
    const res = await sharedSwitchboardRoom.sendDirective(
      'EXEC_FASTBOOT',
      { command: cleanArgs },
      peerId
    );
    return {
      ok: res.ok,
      transport: 'SWITCHBOARD_WSS',
      stdout: res.output || '',
      error: res.ok ? undefined : res.output || 'Remote Fastboot failed',
      latencyMs: Date.now() - t0,
      targetSerial: peerId,
    };
  }

  return {
    ok: false,
    transport: 'HARDWARE_REQUIRED',
    stdout: '',
    error: 'No live Fastboot transport available. Pair in WebUSB Fastboot mode, run the Host WebSocket Bridge (:8765), or connect an On-Device WebView / Switchboard agent.',
    latencyMs: Date.now() - t0,
  };
}

export async function isAnyHardwareConnected(): Promise<{
  connected: boolean;
  transport:
    | 'native_webview'
    | 'webusb_adb'
    | 'webusb_fastboot'
    | 'host_bridge'
    | 'switchboard_wss'
    | 'none';
}> {
  if (isNativeWebViewAvailable()) {
    return { connected: true, transport: 'native_webview' };
  }
  if (sharedWebUsbAdb.isConnected()) {
    return { connected: true, transport: 'webusb_adb' };
  }
  if (sharedWebUsbFastboot.isConnected()) {
    return { connected: true, transport: 'webusb_fastboot' };
  }
  if (sharedHostWsClient.isReady()) {
    return { connected: true, transport: 'host_bridge' };
  }
  if (getLiveSwitchboardPeerId()) {
    return { connected: true, transport: 'switchboard_wss' };
  }
  const cfg = loadHostBridgeConfig();
  const health = await pingHostBridge(cfg, { silent: true });
  if (health.online) {
    return { connected: true, transport: 'host_bridge' };
  }
  return { connected: false, transport: 'none' };
}

export async function probeSameDeviceExecutionPathway(force = false): Promise<SameDeviceExecutionProbe> {
  const nativeWebView = getNativeWebViewCapabilities();
  const cfg = loadHostBridgeConfig();
  const wsReady = sharedHostWsClient.isReady();
  const wsSnap = sharedHostWsClient.getSnapshot();
  const webusbConnected = sharedWebUsbAdb.isConnected();

  let loopbackOnline = wsReady;
  let loopbackTransport: 'ws' | 'http' | 'offline' = wsReady ? 'ws' : 'offline';
  let loopbackHealthError: string | undefined = wsSnap.error;
  let hostname = wsSnap.hostname;
  let platform = wsSnap.platform;
  let arch = wsSnap.arch;
  let latencyMs = wsSnap.latencyMs;

  if (!wsReady) {
    const health = await pingHostBridge(cfg, { silent: !force, force });
    if (health.online) {
      loopbackOnline = true;
      loopbackTransport = sharedHostWsClient.isReady() ? 'ws' : 'http';
      hostname = health.hostname;
      platform = health.platform;
      arch = health.arch;
      latencyMs = health.latencyMs;
      loopbackHealthError = undefined;
    } else {
      loopbackHealthError = health.error;
    }
  } else if (force) {
    await sharedHostWsClient.refreshDevices().catch(() => null);
  }

  const devices = sharedHostWsClient.getSnapshot().devices || [];
  const hasSelfLoopbackDevice = devices.some(
    (d) =>
      d.serial.startsWith('127.0.0.1:') ||
      d.serial.startsWith('localhost:') ||
      d.serial === 'self-device' ||
      d.serial === '127.0.0.1:self'
  );

  const availableTargets = collectConnectedTargets();
  transportSelectionStore.setAvailableTargets(availableTargets);

  const activeChannel: SameDeviceExecutionProbe['activeChannel'] = nativeWebView.available
    ? 'native_webview'
    : loopbackOnline
      ? loopbackTransport === 'ws'
        ? 'loopback_ws'
        : 'loopback_http'
      : webusbConnected
        ? 'webusb_adb'
        : 'none';

  return {
    protocol: POWERSTAGE_PROTOCOL_VERSION,
    activeChannel,
    isSameDeviceCapable: Boolean(nativeWebView.available || loopbackOnline),
    nativeWebView,
    loopbackBridge: {
      online: loopbackOnline,
      transport: loopbackTransport,
      url: cfg.url,
      hostname,
      platform,
      arch,
      latencyMs,
      deviceCount: devices.length,
      hasSelfLoopbackDevice,
      error: loopbackHealthError,
    },
    webusbConnected,
    availableTargets,
  };
}

// Register global universal fallback delegates so ANY caller using sharedWebUsbAdb.shell(...)
// or sharedWebUsbFastboot.command(...) transparently executes over WebSocket Localhost Bridge,
// On-Device WebView, Switchboard WSS Room, or Hotspot TCP whenever WebUSB isn't physically open.
registerUniversalAdbShellDelegate(async (command: string) => {
  const res = await executeLiveAdbShell(command);
  if (!res.ok) {
    throw new Error(res.error || res.stderr || 'No live ADB transport available.');
  }
  return res.stdout;
});

registerUniversalFastbootDelegate(async (cmdString: string) => {
  const res = await executeLiveFastboot(cmdString);
  if (!res.ok) {
    throw new Error(res.error || res.stderr || 'No live Fastboot transport available.');
  }
  return {
    status: 'OKAY',
    payload: res.stdout,
    infoMessages: res.stdout ? res.stdout.split(/\r?\n/).filter(Boolean) : [],
  };
});

