/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  internalCentralBrainRuntime,
  type OrderedPipelineDescriptor,
} from './internalCentralBrainRuntime';

export const POWERSTAGE_PROTOCOL_VERSION = 'powerstage-rpc/1.0' as const;

export type PowerStageRpcChannel =
  | 'native_webview'
  | 'loopback_ws'
  | 'loopback_http'
  | 'webusb_adb';

export type PowerStageRpcOp =
  | 'device_health'
  | 'exec_adb_shell'
  | 'exec_raw_adb'
  | 'exec_raw_fastboot'
  | 'exec_directive'
  | 'exec_safe_script'
  | 'hardware_inventory'
  | 'usb_otg_list'
  | 'ble_scan'
  | 'nfc_status'
  | 'lan_diagnostics'
  | 'lan_wol'
  | 'lan_probe'
  | 'battery_telemetry'
  | 'sensor_snapshot'
  | 'device_admin_status';

export interface PowerStageRpcEnvelope {
  proto: typeof POWERSTAGE_PROTOCOL_VERSION;
  id: string;
  ts: number;
  nonce: string;
  channel: PowerStageRpcChannel;
  op: PowerStageRpcOp;
  payload: Record<string, unknown>;
}

export interface PowerStageRpcResponse {
  proto?: string;
  id?: string;
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  channel?: PowerStageRpcChannel;
  isDeviceOwner?: boolean;
  model?: string;
  sdk?: number;
  error?: string;
}

export interface PowerStageNativeBridgeGlobal {
  dispatchProtocol: (envelopeJson: string) => string;
  getCapabilities?: () => string;
}

export interface NativeHardwarePushEvent {
  type:
    | 'usb_attached'
    | 'usb_detached'
    | 'usb_permission_result'
    | 'nfc_tag_discovered'
    | 'runtime_permissions_updated'
    | string;
  ts: number;
  detail: Record<string, unknown>;
}

declare global {
  interface Window {
    PowerStageNative?: PowerStageNativeBridgeGlobal;
  }
}

export interface NativeWebViewCapabilities {
  available: boolean;
  protocol: string;
  nativeHostVersion?: string;
  model?: string;
  manufacturer?: string;
  sdk?: number;
  isDeviceOwner?: boolean;
  isProfileOwner?: boolean;
  packageName?: string;
  supportsLoopbackHttpWs?: boolean;
  nativeMdns?: boolean;
  nativeUsbOtg?: boolean;
  nativeFastbootUsb?: boolean;
  nativeUsbSerial?: boolean;
  nativeBle?: boolean;
  nativeNfc?: boolean;
  nativeLanWol?: boolean;
  nativeHardwareSensors?: boolean;
  nativeBatteryPd?: boolean;
  nativeCameraTorch?: boolean;
  nativeHapticQc?: boolean;
  nativeDeviceAdmin?: boolean;
  nativeKeepAliveService?: boolean;
  keepAliveActive?: boolean;
}

function createNonce(): string {
  try {
    const arr = new Uint8Array(8);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;
  }
}

export function buildPowerStageRpcEnvelope(
  channel: PowerStageRpcChannel,
  op: PowerStageRpcOp,
  payload: Record<string, unknown> = {}
): PowerStageRpcEnvelope {
  return {
    proto: POWERSTAGE_PROTOCOL_VERSION,
    id: `ps_${Date.now()}_${createNonce().slice(0, 6)}`,
    ts: Date.now(),
    nonce: createNonce(),
    channel,
    op,
    payload,
  };
}

export function isNativeWebViewAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.PowerStageNative) &&
    typeof window.PowerStageNative?.dispatchProtocol === 'function'
  );
}

export function getNativeWebViewCapabilities(): NativeWebViewCapabilities {
  if (!isNativeWebViewAvailable()) {
    return {
      available: false,
      protocol: POWERSTAGE_PROTOCOL_VERSION,
    };
  }

  try {
    const raw = window.PowerStageNative?.getCapabilities?.();
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed.available === false) {
        return {
          available: false,
          protocol: POWERSTAGE_PROTOCOL_VERSION,
        };
      }
      return {
        available: true,
        protocol: String(parsed.protocol || POWERSTAGE_PROTOCOL_VERSION),
        nativeHostVersion: parsed.nativeHostVersion ? String(parsed.nativeHostVersion) : undefined,
        model: parsed.model ? String(parsed.model) : undefined,
        manufacturer: parsed.manufacturer ? String(parsed.manufacturer) : undefined,
        sdk: typeof parsed.sdk === 'number' ? parsed.sdk : undefined,
        isDeviceOwner: Boolean(parsed.isDeviceOwner),
        isProfileOwner: Boolean(parsed.isProfileOwner),
        packageName: parsed.packageName ? String(parsed.packageName) : undefined,
        supportsLoopbackHttpWs: Boolean(parsed.supportsLoopbackHttpWs),
        nativeMdns: Boolean(parsed.nativeMdns),
        nativeUsbOtg: Boolean(parsed.nativeUsbOtg),
        nativeFastbootUsb: Boolean(parsed.nativeFastbootUsb),
        nativeUsbSerial: Boolean(parsed.nativeUsbSerial),
        nativeBle: Boolean(parsed.nativeBle),
        nativeNfc: Boolean(parsed.nativeNfc),
        nativeLanWol: Boolean(parsed.nativeLanWol),
        nativeHardwareSensors: Boolean(parsed.nativeHardwareSensors),
        nativeBatteryPd: Boolean(parsed.nativeBatteryPd),
        nativeCameraTorch: Boolean(parsed.nativeCameraTorch),
        nativeHapticQc: Boolean(parsed.nativeHapticQc),
        nativeDeviceAdmin: Boolean(parsed.nativeDeviceAdmin),
        nativeKeepAliveService: Boolean(parsed.nativeKeepAliveService),
        keepAliveActive: Boolean(parsed.keepAliveActive),
      };
    }
  } catch {
    // Fall back to basic health probe below
  }

  const health = dispatchNativeWebViewProtocol('device_health', {});
  let parsedStdout: Record<string, unknown> = {};
  try {
    if (health.stdout) parsedStdout = JSON.parse(health.stdout) as Record<string, unknown>;
  } catch {
    // ignore non-JSON stdout
  }

  return {
    available: true,
    protocol: POWERSTAGE_PROTOCOL_VERSION,
    model: parsedStdout.model ? String(parsedStdout.model) : undefined,
    manufacturer: parsedStdout.manufacturer ? String(parsedStdout.manufacturer) : undefined,
    sdk: typeof parsedStdout.sdk === 'number' ? parsedStdout.sdk : undefined,
    isDeviceOwner: Boolean(parsedStdout.isDeviceOwner ?? health.isDeviceOwner),
  };
}

export function dispatchNativeWebViewProtocol(
  op: PowerStageRpcOp,
  payload: Record<string, unknown> = {}
): PowerStageRpcResponse {
  if (!isNativeWebViewAvailable() || !window.PowerStageNative) {
    return {
      ok: false,
      exitCode: -1,
      stdout: '',
      stderr: '',
      error: 'PowerStageNative Android WebView @JavascriptInterface is not present in this browser.',
    };
  }

  const envelope = buildPowerStageRpcEnvelope('native_webview', op, payload);
  try {
    const rawReply = window.PowerStageNative.dispatchProtocol(JSON.stringify(envelope));
    const parsed = JSON.parse(rawReply || '{}') as Partial<PowerStageRpcResponse>;
    return {
      proto: parsed.proto || POWERSTAGE_PROTOCOL_VERSION,
      id: parsed.id || envelope.id,
      ok: Boolean(parsed.ok),
      exitCode: typeof parsed.exitCode === 'number' ? parsed.exitCode : parsed.ok ? 0 : 1,
      stdout: String(parsed.stdout || ''),
      stderr: String(parsed.stderr || ''),
      channel: 'native_webview',
      isDeviceOwner: typeof parsed.isDeviceOwner === 'boolean' ? parsed.isDeviceOwner : undefined,
      model: parsed.model ? String(parsed.model) : undefined,
      sdk: typeof parsed.sdk === 'number' ? parsed.sdk : undefined,
      error: parsed.error ? String(parsed.error) : undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: '',
      channel: 'native_webview',
      error: err?.message || 'Native WebView protocol dispatch threw an exception.',
    };
  }
}

/**
 * Routes a native Android APK hardware RPC through Stage 1 (URAL v1.0) -> Stage 2 (Central Application Brain)
 * before executing on `window.PowerStageNative`.
 */
export async function dispatchNativeWebViewOrdered(
  op: PowerStageRpcOp,
  payload: Record<string, unknown> = {},
  options?: Partial<Pick<OrderedPipelineDescriptor, 'domain' | 'channelId' | 'ownerFeature' | 'exclusive'>>
): Promise<PowerStageRpcResponse> {
  return internalCentralBrainRuntime.runOrderedPipeline(
    {
      domain: options?.domain ?? 'connect',
      channelId: options?.channelId ?? 'native_webview',
      operation: `native_apk:${op}`,
      command: typeof payload.args === 'string' ? payload.args : op,
      ownerFeature: options?.ownerFeature ?? 'NativeAndroidApkBridge',
      exclusive: options?.exclusive,
    },
    async () => dispatchNativeWebViewProtocol(op, payload)
  );
}

function parseJsonResponse<T = Record<string, unknown>>(
  res: PowerStageRpcResponse
): { ok: boolean; data?: T; error?: string; raw: PowerStageRpcResponse } {
  if (!res.ok) {
    return { ok: false, error: res.error || res.stderr || 'Native hardware call failed.', raw: res };
  }
  try {
    const parsed = res.stdout ? (JSON.parse(res.stdout) as T) : undefined;
    return { ok: true, data: parsed, raw: res };
  } catch {
    return { ok: true, raw: res };
  }
}

export async function getNativeHardwareInventory() {
  const res = await dispatchNativeWebViewOrdered('hardware_inventory', {}, { domain: 'hardware' });
  return parseJsonResponse(res);
}

export async function listNativeUsbOtgTargets() {
  const res = await dispatchNativeWebViewOrdered('usb_otg_list', {}, { domain: 'connect' });
  return parseJsonResponse(res);
}

export async function runNativeFastbootCommand(args: string) {
  const res = await dispatchNativeWebViewOrdered(
    'exec_raw_fastboot',
    { args },
    { domain: 'hardware', channelId: 'webusb_fastboot', exclusive: true }
  );
  return res;
}

export async function runNativeBleScan(durationMs = 3000) {
  const res = await dispatchNativeWebViewOrdered(
    'ble_scan',
    { durationMs },
    { domain: 'connect', channelId: 'scanner_discovery' }
  );
  return parseJsonResponse(res);
}

export async function getNativeNfcStatus() {
  const res = await dispatchNativeWebViewOrdered(
    'nfc_status',
    {},
    { domain: 'connect', channelId: 'scanner_discovery' }
  );
  return parseJsonResponse(res);
}

export async function getNativeLanDiagnostics() {
  const res = await dispatchNativeWebViewOrdered(
    'lan_diagnostics',
    {},
    { domain: 'connect', channelId: 'hotspot_tcp' }
  );
  return parseJsonResponse(res);
}

export async function sendNativeWakeOnLan(
  macAddress: string,
  broadcastIp = '255.255.255.255',
  port = 9
) {
  const res = await dispatchNativeWebViewOrdered(
    'lan_wol',
    { macAddress, broadcastIp, port },
    { domain: 'connect', channelId: 'udp_datagram' }
  );
  return parseJsonResponse(res);
}

export async function probeNativeLocalTcp(host: string, port: number, timeoutMs = 1800) {
  const res = await dispatchNativeWebViewOrdered(
    'lan_probe',
    { host, port, timeoutMs },
    { domain: 'connect', channelId: 'hotspot_tcp' }
  );
  return parseJsonResponse(res);
}

export async function getNativeBatteryTelemetry() {
  const res = await dispatchNativeWebViewOrdered('battery_telemetry', {}, { domain: 'hardware' });
  return parseJsonResponse(res);
}

export async function getNativeSensorSnapshot() {
  const res = await dispatchNativeWebViewOrdered('sensor_snapshot', {}, { domain: 'hardware' });
  return parseJsonResponse(res);
}

export async function getNativeDeviceAdminStatus() {
  const res = await dispatchNativeWebViewOrdered('device_admin_status', {}, { domain: 'stage' });
  return parseJsonResponse(res);
}

export async function setNativeTorch(enabled: boolean) {
  const res = await dispatchNativeWebViewOrdered(
    'exec_directive',
    { directive: enabled ? 'torch_on' : 'torch_off' },
    { domain: 'hardware' }
  );
  return parseJsonResponse(res);
}

export async function triggerNativeHaptic(durationMs = 120) {
  const res = await dispatchNativeWebViewOrdered(
    'exec_directive',
    { directive: 'haptic_pulse', durationMs },
    { domain: 'hardware' }
  );
  return parseJsonResponse(res);
}

export async function controlNativeKeepAliveService(active: boolean) {
  const res = await dispatchNativeWebViewOrdered(
    'exec_directive',
    { directive: active ? 'start_keep_alive' : 'stop_keep_alive' },
    { domain: 'system' }
  );
  return parseJsonResponse(res);
}

export async function requestNativeRuntimePermissions() {
  return dispatchNativeWebViewOrdered(
    'exec_directive',
    { directive: 'request_runtime_permissions' },
    { domain: 'stage' }
  );
}

/**
 * Subscribes to live native Android hardware events pushed from `MainActivity` / `PowerStageNativeBridge`
 * (USB-OTG hotplug, USB permission results, NFC tag taps, runtime permission grants).
 */
export function subscribeNativeHardwareEvents(
  listener: (event: NativeHardwarePushEvent) => void
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<NativeHardwarePushEvent>;
    if (custom?.detail && typeof custom.detail.type === 'string') {
      listener(custom.detail);
    }
  };
  window.addEventListener('powerstage:native-hardware-event', handler);
  return () => window.removeEventListener('powerstage:native-hardware-event', handler);
}
