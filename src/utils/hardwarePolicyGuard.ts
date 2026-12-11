/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — Unified Browser Hardware Policy & Permissions-Policy Guard
 * Normalizes SecurityError / Permissions-Policy / NotAllowedError denials across
 * WebUSB, WebSerial, WebHID, WebBluetooth, Microphone, and Camera across all panels,
 * and exposes clean iframe/standalone context detection for first-run onboarding.
 */

export type HardwarePolicyApiLabel =
  | 'WebUSB'
  | 'WebHID'
  | 'WebSerial'
  | 'WebBluetooth'
  | 'Microphone'
  | 'Camera';

export interface BrowserHardwarePolicySnapshot {
  isEmbedded: boolean;
  standaloneUrl: string;
  usbAllowed: boolean;
  serialAllowed: boolean;
  hidAllowed: boolean;
  bluetoothAllowed: boolean;
  microphoneAllowed: boolean;
  cameraAllowed: boolean;
  restrictedApis: HardwarePolicyApiLabel[];
}

export function isEmbeddedIframeContext(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getSafeStandaloneAppUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.location.href;
  } catch {
    return '';
  }
}

function checkPolicyAllowsFeature(
  featureName: string,
  fallbackIfUnsupported: boolean
): boolean {
  if (typeof document === 'undefined') return fallbackIfUnsupported;
  try {
    const policy =
      (document as any).permissionsPolicy || (document as any).featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function') {
      return Boolean(policy.allowsFeature(featureName));
    }
  } catch {
    // Ignore restricted policy introspection errors
  }
  return fallbackIfUnsupported;
}

export function detectPermissionsPolicySupport(): BrowserHardwarePolicySnapshot {
  const isEmbedded = isEmbeddedIframeContext();
  const hasNavigator = typeof navigator !== 'undefined';

  const usbAllowed =
    hasNavigator &&
    Boolean((navigator as any).usb) &&
    checkPolicyAllowsFeature('usb', true);
  const serialAllowed =
    hasNavigator &&
    Boolean((navigator as any).serial) &&
    checkPolicyAllowsFeature('serial', true);
  const hidAllowed =
    hasNavigator &&
    Boolean((navigator as any).hid) &&
    checkPolicyAllowsFeature('hid', true);
  const bluetoothAllowed =
    hasNavigator &&
    Boolean((navigator as any).bluetooth) &&
    checkPolicyAllowsFeature('bluetooth', true);
  const microphoneAllowed =
    hasNavigator &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    checkPolicyAllowsFeature('microphone', true);
  const cameraAllowed =
    hasNavigator &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    checkPolicyAllowsFeature('camera', true);

  const restrictedApis: HardwarePolicyApiLabel[] = [];
  if (!usbAllowed) restrictedApis.push('WebUSB');
  if (!serialAllowed) restrictedApis.push('WebSerial');
  if (!hidAllowed) restrictedApis.push('WebHID');
  if (!microphoneAllowed) restrictedApis.push('Microphone');
  if (!cameraAllowed) restrictedApis.push('Camera');

  return {
    isEmbedded,
    standaloneUrl: getSafeStandaloneAppUrl(),
    usbAllowed,
    serialAllowed,
    hidAllowed,
    bluetoothAllowed,
    microphoneAllowed,
    cameraAllowed,
    restrictedApis,
  };
}

export interface ElevatedBrowserCapabilitiesState {
  persistentStorage: 'granted' | 'prompt' | 'unsupported';
  wakeLockActive: boolean;
  wakeLockSupported: boolean;
  notifications: NotificationPermission | 'unsupported';
  clipboardWrite: 'granted' | 'prompt' | 'denied' | 'unsupported';
  policy: BrowserHardwarePolicySnapshot;
}

let activeScreenWakeLock: any = null;

export async function inspectElevatedBrowserCapabilities(): Promise<ElevatedBrowserCapabilitiesState> {
  const policy = detectPermissionsPolicySupport();
  const hasNav = typeof navigator !== 'undefined';

  let persistentStorage: 'granted' | 'prompt' | 'unsupported' = 'unsupported';
  if (hasNav && navigator.storage && typeof navigator.storage.persisted === 'function') {
    try {
      const persisted = await navigator.storage.persisted();
      persistentStorage = persisted ? 'granted' : 'prompt';
    } catch {
      persistentStorage = 'prompt';
    }
  }

  const wakeLockSupported = Boolean(hasNav && (navigator as any).wakeLock?.request);
  const wakeLockActive = Boolean(activeScreenWakeLock && !activeScreenWakeLock.released);

  const notifications: NotificationPermission | 'unsupported' =
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';

  let clipboardWrite: 'granted' | 'prompt' | 'denied' | 'unsupported' =
    hasNav && typeof navigator.clipboard?.writeText === 'function' ? 'prompt' : 'unsupported';
  if (hasNav && typeof navigator.permissions?.query === 'function') {
    try {
      const status = await navigator.permissions.query({
        name: 'clipboard-write' as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
        clipboardWrite = status.state;
      }
    } catch {
      // Some browsers do not expose clipboard-write via permissions.query
    }
  }

  return {
    persistentStorage,
    wakeLockActive,
    wakeLockSupported,
    notifications,
    clipboardWrite,
    policy,
  };
}

export async function activateElevatedBrowserCapabilities(): Promise<{
  state: ElevatedBrowserCapabilitiesState;
  notes: string[];
}> {
  const notes: string[] = [];

  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      const granted = await navigator.storage.persist();
      notes.push(
        granted
          ? 'Persistent browser storage granted (IndexedDB & staging manifests protected from eviction).'
          : 'Persistent browser storage requested (browser heuristic deferred).'
      );
    } catch (err: any) {
      notes.push(`Persistent storage request skipped: ${err?.message || 'not allowed'}`);
    }
  }

  if (typeof navigator !== 'undefined' && (navigator as any).wakeLock?.request) {
    try {
      if (!activeScreenWakeLock || activeScreenWakeLock.released) {
        activeScreenWakeLock = await (navigator as any).wakeLock.request('screen');
        activeScreenWakeLock.addEventListener?.('release', () => {
          activeScreenWakeLock = null;
        });
      }
      notes.push('Screen Wake Lock acquired (workstation stays awake during unattended batch staging).');
    } catch (err: any) {
      notes.push(`Screen Wake Lock unavailable: ${err?.message || 'requires visible standalone tab'}`);
    }
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    try {
      const perm = await Notification.requestPermission();
      notes.push(`Desktop alert notifications: ${perm}.`);
    } catch {
      notes.push('Notification prompt skipped by frame policy.');
    }
  }

  const state = await inspectElevatedBrowserCapabilities();
  return { state, notes };
}

export async function releaseElevatedWakeLock(): Promise<void> {
  try {
    if (activeScreenWakeLock && !activeScreenWakeLock.released) {
      await activeScreenWakeLock.release();
    }
  } catch {
    // ignore release errors
  } finally {
    activeScreenWakeLock = null;
  }
}

export function isPermissionsPolicyError(err: unknown): boolean {
  const anyErr = err as { name?: string; message?: string } | null | undefined;
  const raw = String(anyErr?.message || anyErr || '').trim();
  const name = String(anyErr?.name || '');
  return (
    name === 'SecurityError' ||
    /permissions?\s*policy|disallowed\s+by\s+(permissions|feature)|feature\s+policy/i.test(
      raw
    )
  );
}

export function formatHardwarePolicyError(
  err: unknown,
  apiLabel: HardwarePolicyApiLabel = 'WebUSB'
): string {
  const anyErr = err as { name?: string; message?: string } | null | undefined;
  const raw = String(anyErr?.message || anyErr || '').trim();
  const name = String(anyErr?.name || '');

  if (isPermissionsPolicyError(err)) {
    if (apiLabel === 'Microphone' || apiLabel === 'Camera') {
      return `${apiLabel} access is blocked by the embedded preview frame's Permissions-Policy. Open the app directly in a standalone Chrome/Edge tab or allow ${apiLabel} in Chrome site settings.`;
    }
    return `${apiLabel} is blocked by the embedded preview frame's Permissions-Policy. Open the app directly in a standalone Chrome/Edge tab for direct USB/Serial hardware access, or connect via Host Bridge / Wireless Switchboard.`;
  }

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /permission\s+denied|not\s+allowed/i.test(raw)
  ) {
    if (apiLabel === 'Microphone') {
      return 'Microphone permission denied by browser or site settings. Allow Microphone in Chrome site settings (or open in a standalone tab), or tap Decode .WAV to decode an audio file offline.';
    }
    return `${apiLabel} permission was denied by the browser or site settings. Grant permission in Chrome site settings or open in a standalone Chrome/Edge tab.`;
  }

  if (
    name === 'NotFoundError' ||
    /no device selected|no port selected/i.test(raw)
  ) {
    return `No ${apiLabel} device was selected in the browser picker.`;
  }

  return raw || `${apiLabel} request failed.`;
}

export async function requestUsbDeviceSafe(
  usb: any,
  options: { filters: any[] }
): Promise<any> {
  if (!usb || typeof usb.requestDevice !== 'function') {
    throw new Error(
      'WebUSB is unavailable in this browser context. Open in Chrome or Edge over HTTPS (standalone tab).'
    );
  }
  try {
    return await usb.requestDevice(options);
  } catch (err) {
    throw new Error(formatHardwarePolicyError(err, 'WebUSB'));
  }
}

export async function requestSerialPortSafe(
  serial: any,
  options?: { filters?: any[] }
): Promise<any> {
  if (!serial || typeof serial.requestPort !== 'function') {
    throw new Error(
      'WebSerial is unavailable in this browser context. Open in Desktop Chrome or Edge over HTTPS.'
    );
  }
  try {
    return options ? await serial.requestPort(options) : await serial.requestPort();
  } catch (err) {
    throw new Error(formatHardwarePolicyError(err, 'WebSerial'));
  }
}

export async function requestHidDevicesSafe(
  hid: any,
  options: { filters: any[] } = { filters: [] }
): Promise<any[]> {
  if (!hid || typeof hid.requestDevice !== 'function') {
    throw new Error(
      'WebHID is unavailable in this browser context. Use Desktop Chrome or Edge over HTTPS.'
    );
  }
  try {
    return (await hid.requestDevice(options)) || [];
  } catch (err) {
    throw new Error(formatHardwarePolicyError(err, 'WebHID'));
  }
}

export async function requestBluetoothDeviceSafe(
  bt: any,
  options: any
): Promise<any> {
  if (!bt || typeof bt.requestDevice !== 'function') {
    throw new Error(
      'WebBluetooth is unavailable in this browser context. Use Chrome or Edge over HTTPS.'
    );
  }
  try {
    return await bt.requestDevice(options);
  } catch (err) {
    throw new Error(formatHardwarePolicyError(err, 'WebBluetooth'));
  }
}
