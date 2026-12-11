/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency universal fallback delegate registry so WebUSB transports
 * never hit ESM circular TDZ errors when registering cross-transport delegates.
 */

import type { FastbootResponse } from './webUsbFastbootTransport';

export type UniversalAdbShellDelegate = (command: string) => Promise<string>;
export type UniversalFastbootDelegate = (cmdString: string) => Promise<FastbootResponse>;

const delegateState: {
  adbShell: UniversalAdbShellDelegate | null;
  fastboot: UniversalFastbootDelegate | null;
} = {
  adbShell: null,
  fastboot: null,
};

export function setUniversalAdbShellDelegate(fn: UniversalAdbShellDelegate): void {
  delegateState.adbShell = fn;
}

export function getUniversalAdbShellDelegate(): UniversalAdbShellDelegate | null {
  return delegateState.adbShell;
}

export function setUniversalFastbootDelegate(fn: UniversalFastbootDelegate): void {
  delegateState.fastboot = fn;
}

export function getUniversalFastbootDelegate(): UniversalFastbootDelegate | null {
  return delegateState.fastboot;
}
