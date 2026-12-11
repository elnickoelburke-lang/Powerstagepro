/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type PreferredAdbTransport = 'auto' | 'native_webview' | 'webusb_adb' | 'host_bridge';

export interface ConnectedAdbTarget {
  id: string;
  serial: string;
  label: string;
  transport: 'native_webview' | 'webusb_adb' | 'host_bridge';
  state: string;
  model?: string;
  isSelfLoopback?: boolean;
}

export interface TransportSelectionSnapshot {
  preferredTransport: PreferredAdbTransport;
  targetSerial: string;
  availableTargets: ConnectedAdbTarget[];
  lastProbedAt: number;
}

const PREF_STORAGE_KEY = 'powerstage_preferred_adb_transport_v1';
const SERIAL_STORAGE_KEY = 'powerstage_target_adb_serial_v1';

function loadInitialPreferredTransport(): PreferredAdbTransport {
  try {
    const raw = localStorage.getItem(PREF_STORAGE_KEY);
    if (
      raw === 'auto' ||
      raw === 'native_webview' ||
      raw === 'webusb_adb' ||
      raw === 'host_bridge'
    ) {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function loadInitialTargetSerial(): string {
  try {
    return (sessionStorage.getItem(SERIAL_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

class TransportSelectionStore {
  private snapshot: TransportSelectionSnapshot = {
    preferredTransport: loadInitialPreferredTransport(),
    targetSerial: loadInitialTargetSerial(),
    availableTargets: [],
    lastProbedAt: 0,
  };

  private listeners = new Set<(snap: TransportSelectionSnapshot) => void>();

  getSnapshot(): TransportSelectionSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snap: TransportSelectionSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  setPreferredTransport(preferredTransport: PreferredAdbTransport): void {
    try {
      localStorage.setItem(PREF_STORAGE_KEY, preferredTransport);
    } catch {
      // ignore
    }
    this.snapshot = {
      ...this.snapshot,
      preferredTransport,
    };
    this.emit();
  }

  setTargetSerial(serial: string): void {
    const clean = serial.trim();
    try {
      if (clean) {
        sessionStorage.setItem(SERIAL_STORAGE_KEY, clean);
      } else {
        sessionStorage.removeItem(SERIAL_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
    this.snapshot = {
      ...this.snapshot,
      targetSerial: clean,
    };
    this.emit();
  }

  setAvailableTargets(targets: ConnectedAdbTarget[]): void {
    let nextSerial = this.snapshot.targetSerial;
    if (nextSerial && targets.length > 0 && !targets.some((t) => t.serial === nextSerial)) {
      nextSerial = targets[0].serial;
    } else if (!nextSerial && targets.length === 1) {
      nextSerial = targets[0].serial;
    }

    if (nextSerial !== this.snapshot.targetSerial) {
      try {
        if (nextSerial) {
          sessionStorage.setItem(SERIAL_STORAGE_KEY, nextSerial);
        } else {
          sessionStorage.removeItem(SERIAL_STORAGE_KEY);
        }
      } catch {
        // ignore
      }
    }

    this.snapshot = {
      ...this.snapshot,
      targetSerial: nextSerial,
      availableTargets: targets,
      lastProbedAt: Date.now(),
    };
    this.emit();
  }
}

export const transportSelectionStore = new TransportSelectionStore();

export function sanitizeAdbSerialToken(serial: string | undefined): string {
  const clean = (serial || '').trim();
  if (!clean) return '';
  return /^[A-Za-z0-9._:/-]+$/.test(clean) ? clean : '';
}
