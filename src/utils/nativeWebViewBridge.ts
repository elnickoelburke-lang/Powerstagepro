/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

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
  | 'exec_safe_script';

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

declare global {
  interface Window {
    PowerStageNative?: PowerStageNativeBridgeGlobal;
  }
}

export interface NativeWebViewCapabilities {
  available: boolean;
  protocol: string;
  model?: string;
  manufacturer?: string;
  sdk?: number;
  isDeviceOwner?: boolean;
  packageName?: string;
  supportsLoopbackHttpWs?: boolean;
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
      return {
        available: true,
        protocol: String(parsed.protocol || POWERSTAGE_PROTOCOL_VERSION),
        model: parsed.model ? String(parsed.model) : undefined,
        manufacturer: parsed.manufacturer ? String(parsed.manufacturer) : undefined,
        sdk: typeof parsed.sdk === 'number' ? parsed.sdk : undefined,
        isDeviceOwner: Boolean(parsed.isDeviceOwner),
        packageName: parsed.packageName ? String(parsed.packageName) : undefined,
        supportsLoopbackHttpWs: Boolean(parsed.supportsLoopbackHttpWs),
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
